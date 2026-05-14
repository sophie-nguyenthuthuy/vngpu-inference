/**
 * Usage publishing.
 *
 * Two sinks, both written to in fire-and-forget fashion after the response
 * has been sent:
 *
 *   1. Kafka — durable stream consumed by the billing service.
 *   2. Postgres — source of truth for the dashboard.
 *
 * If Kafka is down, we still write Postgres; if Postgres is down, we still
 * write Kafka and a backfill cron reconciles. We never block the response on
 * either.
 */
import { Kafka, type Producer, Partitioners } from 'kafkajs';
import { getDb, usageEvents } from '@vngpu/db';
import type { RegionId } from '@vngpu/shared';
import { loadConfig } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { inferenceTokensTotal } from '../lib/metrics.js';

const cfg = loadConfig();

const kafka = new Kafka({
  clientId: cfg.KAFKA_CLIENT_ID,
  brokers: cfg.KAFKA_BROKERS.split(',').map((s) => s.trim()),
  retry: { retries: 3, initialRetryTime: 50 },
});

let producer: Producer | undefined;
let producerReady = false;

export async function startUsageProducer(): Promise<void> {
  producer = kafka.producer({
    createPartitioner: Partitioners.DefaultPartitioner,
    allowAutoTopicCreation: false,
    idempotent: true, // exactly-once-ish within a session
  });
  await producer.connect();
  producerReady = true;
  logger.info('kafka producer ready');
}

export async function stopUsageProducer(): Promise<void> {
  if (producer) await producer.disconnect();
  producerReady = false;
}

export interface UsageRecord {
  id: string;
  tenantId: string;
  apiKeyId: string;
  workerId: string;
  region: RegionId;
  model: string;
  priority: 'realtime' | 'batch';
  inputTokens: number;
  outputTokens: number;
  audioMinutesX1000: number;
  costVnd: bigint;
  ttftMs: number | null;
  totalMs: number;
  statusCode: number;
  errorCode: string | null;
  createdAt: Date;
}

export function recordUsage(rec: UsageRecord): void {
  // Increment prom counters synchronously — cheap.
  if (rec.inputTokens > 0) {
    inferenceTokensTotal.inc(
      { model: rec.model, direction: 'in', priority: rec.priority, region: rec.region },
      rec.inputTokens,
    );
  }
  if (rec.outputTokens > 0) {
    inferenceTokensTotal.inc(
      { model: rec.model, direction: 'out', priority: rec.priority, region: rec.region },
      rec.outputTokens,
    );
  }

  // Fire-and-forget Kafka publish.
  if (producerReady && producer) {
    producer
      .send({
        topic: cfg.KAFKA_USAGE_TOPIC,
        messages: [
          {
            key: rec.tenantId, // partition by tenant for ordered per-tenant billing
            value: JSON.stringify({
              ...rec,
              costVnd: rec.costVnd.toString(), // JSON can't hold BigInt
              createdAt: rec.createdAt.toISOString(),
            }),
          },
        ],
        acks: 1,
      })
      .catch((err) => logger.warn({ err }, 'kafka usage publish failed'));
  }

  // Fire-and-forget Postgres write.
  const db = getDb();
  db.insert(usageEvents)
    .values({
      id: rec.id,
      tenantId: rec.tenantId,
      apiKeyId: rec.apiKeyId,
      workerId: rec.workerId,
      region: rec.region,
      model: rec.model,
      priority: rec.priority,
      inputTokens: rec.inputTokens,
      outputTokens: rec.outputTokens,
      audioMinutes: rec.audioMinutesX1000,
      costVnd: rec.costVnd,
      ttftMs: rec.ttftMs,
      totalMs: rec.totalMs,
      statusCode: rec.statusCode,
      errorCode: rec.errorCode,
      createdAt: rec.createdAt,
    })
    .catch((err) => logger.warn({ err, recId: rec.id }, 'usage db insert failed'));
}
