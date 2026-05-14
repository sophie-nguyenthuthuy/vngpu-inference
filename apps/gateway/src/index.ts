/**
 * Gateway entrypoint.
 *
 * Boot order matters:
 *   1. Load config (will exit if invalid).
 *   2. Open Postgres pool, ping Redis, connect Kafka producer.
 *   3. Start the worker-registry refresh loop.
 *   4. Install middleware (CORS, helmet, observability, auth).
 *   5. Mount routes.
 *   6. listen() on the configured port.
 *
 * Shutdown is symmetric — we drain in-flight requests for up to 25s
 * (K8s sends SIGTERM with a 30s default terminationGracePeriodSeconds).
 */
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import sensible from '@fastify/sensible';
import { loadConfig } from './lib/config.js';
import { logger } from './lib/logger.js';
import { closeDb } from '@vngpu/db';
import { redis } from './lib/redis.js';
import {
  startUsageProducer,
  stopUsageProducer,
} from './services/usage.js';
import {
  refreshWorkers,
  startWorkerRegistry,
  stopWorkerRegistry,
} from './services/worker-registry.js';
import auth from './middleware/auth.js';
import observability from './middleware/observability.js';
import { registerHealth } from './routes/health.js';
import { registerModels } from './routes/models.js';
import { registerChatCompletions } from './routes/chat-completions.js';
import { registerInternalWorkers } from './routes/internal-workers.js';

const cfg = loadConfig();

async function main(): Promise<void> {
  const app = Fastify({
    loggerInstance: logger,
    disableRequestLogging: false,
    trustProxy: cfg.GATEWAY_TRUSTED_PROXIES.split(',').map((s) => s.trim()),
    // We do our own genReqId because we want ULIDs for log grep.
    genReqId: () => {
      // 26-char ULID lite — good enough for request ids.
      const ts = Date.now().toString(36);
      const rand = Math.random().toString(36).slice(2, 12);
      return `${ts}${rand}`;
    },
    // 8 MB max body — much larger than any reasonable chat payload, much
    // smaller than what would let an attacker exhaust memory.
    bodyLimit: 8 * 1024 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  });

  await app.register(sensible);
  await app.register(cors, {
    origin: true,
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    exposedHeaders: ['X-Request-Id', 'X-VNGPU-Worker-Id', 'Server-Timing'],
  });
  await app.register(helmet, {
    contentSecurityPolicy: false, // not a browser app
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
  await app.register(observability);
  await app.register(auth);

  // Routes
  registerHealth(app);
  registerModels(app);
  registerChatCompletions(app);
  registerInternalWorkers(app);

  // Background services
  await startUsageProducer().catch((err) =>
    // Non-fatal — gateway can run with Kafka degraded.
    logger.warn({ err }, 'kafka producer failed to start; degraded'),
  );
  await refreshWorkers();
  startWorkerRegistry();

  await app.listen({ port: cfg.GATEWAY_PORT, host: cfg.GATEWAY_BIND });
  logger.info(
    { port: cfg.GATEWAY_PORT, region: cfg.GATEWAY_REGION },
    'gateway listening',
  );

  // ── Graceful shutdown ───────────────────────────────────────────────
  let shuttingDown = false;
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info({ sig }, 'shutdown requested, draining…');

      // 1. Stop accepting new connections.
      await app.close();
      // 2. Give in-flight requests a moment to settle.
      await sleep(1_000);
      // 3. Tear down background services.
      stopWorkerRegistry();
      await stopUsageProducer();
      await redis.quit().catch(() => undefined);
      await closeDb();
      logger.info('shutdown complete');
      process.exit(0);
    });
  }
}

main().catch((err) => {
  logger.fatal({ err }, 'fatal boot error');
  process.exit(1);
});
