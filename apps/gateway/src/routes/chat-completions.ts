/**
 * POST /v1/chat/completions — OpenAI-compatible chat completions.
 *
 * Streaming and non-streaming. We proxy the worker's response byte-for-byte
 * with two augmentations:
 *
 *   1. The final SSE chunk has a usage block and a `vngpu` block with
 *      worker_id, region, ttft_ms, total_ms, and cost_vnd. OpenAI clients
 *      ignore the `vngpu` field; ours surface it on the dashboard.
 *   2. After the response finishes, we publish a usage event.
 *
 * Token accounting is reported by the worker (it has the tokenizer). The
 * gateway trusts the worker because the worker is in our IDC, mTLS-authed,
 * and runs our image.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { request as undiciRequest } from 'undici';
import {
  ErrorCode,
  apiError,
  costVnd,
  httpStatusForCode,
  isRegion,
  MODELS,
  type RegionId,
} from '@vngpu/shared';
import { pulid } from '@vngpu/db/ulid';
import { loadConfig } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { check as rateLimitCheck } from '../services/rate-limit.js';
import {
  decInflight,
  incInflight,
  pickWorker,
  type Worker,
} from '../services/worker-registry.js';
import { recordUsage } from '../services/usage.js';
import { inferenceErrorsTotal, inferenceTtftSeconds, rateLimitDropsTotal } from '../lib/metrics.js';

const cfg = loadConfig();

const bodySchema = z
  .object({
    model: z.string().min(1),
    messages: z
      .array(
        z.object({
          role: z.enum(['system', 'user', 'assistant', 'tool']),
          content: z.string(),
          name: z.string().optional(),
          tool_call_id: z.string().optional(),
        }),
      )
      .min(1),
    stream: z.boolean().optional().default(false),
    max_tokens: z.number().int().positive().max(8192).optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    n: z.literal(1).optional().default(1), // multi-choice not supported (yet)
    stop: z.union([z.string(), z.array(z.string())]).optional(),
    user: z.string().optional(),
  })
  .passthrough(); // forward unknown fields to the worker

export function registerChatCompletions(app: FastifyInstance<any, any, any, any, any>): void {
  app.post('/v1/chat/completions', async (req, reply) => {
    const key = req.apiKey!;
    const requestId = pulid('req');

    // ── 1. Parse + validate ────────────────────────────────────────────
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      reply
        .code(httpStatusForCode(ErrorCode.INVALID_REQUEST))
        .send(apiError(ErrorCode.INVALID_REQUEST, parsed.error.issues[0]!.message, 'body'));
      return;
    }
    const body = parsed.data;

    const model = MODELS[body.model];
    if (!model) {
      reply
        .code(httpStatusForCode(ErrorCode.MODEL_UNKNOWN))
        .send(apiError(ErrorCode.MODEL_UNKNOWN, `Unknown model: ${body.model}`, 'model'));
      return;
    }

    // ── 2. Resolve target region ───────────────────────────────────────
    const region = resolveRegion(req, key.pinRegion);
    if (!region) {
      reply
        .code(httpStatusForCode(ErrorCode.INVALID_REQUEST))
        .send(apiError(ErrorCode.INVALID_REQUEST, 'Invalid X-VNGPU-Region', 'X-VNGPU-Region'));
      return;
    }

    const priority = (req.headers['x-vngpu-priority'] as string | undefined) === 'batch'
      ? 'batch'
      : 'realtime';

    // ── 3. Rate-limit + quota ──────────────────────────────────────────
    const rps = key.rpsLimit > 0 ? key.rpsLimit : 30; // default 30 rps per key
    const rl = await rateLimitCheck(`rl:rps:${key.apiKeyId}`, 1000, rps);
    if (!rl.allowed) {
      rateLimitDropsTotal.inc({ reason: 'rps', region: cfg.GATEWAY_REGION });
      reply
        .header('Retry-After', '1')
        .code(httpStatusForCode(ErrorCode.RATE_LIMITED))
        .send(apiError(ErrorCode.RATE_LIMITED, `Rate limit ${rps} req/s exceeded.`));
      return;
    }

    if (key.creditBalanceVnd <= 0n && key.tenantStatus === 'active') {
      // Credits exhausted; postpaid customers (creditBalance can be negative
      // up to a contracted floor) pass this check. MVP: treat 0 as exhausted.
      rateLimitDropsTotal.inc({ reason: 'credits', region: cfg.GATEWAY_REGION });
      reply
        .code(httpStatusForCode(ErrorCode.CREDITS_EXHAUSTED))
        .send(apiError(ErrorCode.CREDITS_EXHAUSTED, 'Credit balance is zero.'));
      return;
    }

    // ── 4. Pick worker ─────────────────────────────────────────────────
    const worker = pickWorker(body.model, region);
    if (!worker) {
      inferenceErrorsTotal.inc({ code: ErrorCode.NO_WORKER_AVAILABLE, model: body.model, region });
      reply
        .code(httpStatusForCode(ErrorCode.NO_WORKER_AVAILABLE))
        .send(
          apiError(
            ErrorCode.NO_WORKER_AVAILABLE,
            `No worker available for ${body.model} in ${region}. Retry shortly.`,
          ),
        );
      return;
    }

    incInflight(worker.id);
    const startNs = process.hrtime.bigint();

    try {
      if (body.stream) {
        await streamingProxy(req, reply, body, worker, region, priority, requestId, key, startNs);
      } else {
        await nonStreamingProxy(reply, body, worker, region, priority, requestId, key, startNs);
      }
    } finally {
      decInflight(worker.id);
    }
  });
}

function resolveRegion(
  req: FastifyRequest,
  pin: 'hn-vnpt' | 'hcm-viettel' | null,
): RegionId | null {
  if (pin) return pin;
  const header = req.headers['x-vngpu-region'];
  if (typeof header === 'string' && header.length > 0) {
    if (!isRegion(header)) return null;
    return header;
  }
  // Fall back to the region this gateway lives in.
  return cfg.GATEWAY_REGION;
}

// ── Streaming proxy ────────────────────────────────────────────────────────
async function streamingProxy(
  req: FastifyRequest,
  reply: FastifyReply,
  body: unknown,
  worker: Worker,
  region: RegionId,
  priority: 'realtime' | 'batch',
  requestId: string,
  key: NonNullable<FastifyRequest['apiKey']>,
  startNs: bigint,
): Promise<void> {
  reply.raw.setHeader('Content-Type', 'text/event-stream');
  reply.raw.setHeader('Cache-Control', 'no-cache');
  reply.raw.setHeader('Connection', 'keep-alive');
  reply.raw.setHeader('X-Request-Id', requestId);
  reply.raw.setHeader('X-VNGPU-Worker-Id', worker.id);
  reply.raw.flushHeaders();

  type UsageBlock = { prompt_tokens: number; completion_tokens: number };
  let firstTokenNs: bigint | null = null;
  let usage: UsageBlock | null = null;
  let aborted = false;

  req.raw.on('close', () => {
    if (!reply.raw.writableEnded) aborted = true;
  });

  try {
    const upstream = await undiciRequest(`${worker.address}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-request-id': requestId,
      },
      body: JSON.stringify({ ...(body as object), stream: true }),
      bodyTimeout: 120_000,
      headersTimeout: 30_000,
      // mTLS dispatcher is wired in app boot; undici picks it up via env.
    });

    if (upstream.statusCode >= 500) {
      throw new Error(`upstream ${upstream.statusCode}`);
    }

    for await (const chunk of upstream.body) {
      if (aborted) {
        upstream.body.destroy();
        break;
      }
      if (firstTokenNs === null) {
        firstTokenNs = process.hrtime.bigint();
        const ttftSec = Number(firstTokenNs - startNs) / 1e9;
        inferenceTtftSeconds.observe(
          { model: (body as { model: string }).model, priority, region },
          ttftSec,
        );
        reply.raw.setHeader('Server-Timing', `ttft;dur=${(ttftSec * 1000).toFixed(1)}`);
      }
      reply.raw.write(chunk);

      // Look for a usage block in the final chunk. The worker emits a
      // trailing `data: {"usage":...}` line before `data: [DONE]`.
      const text = chunk.toString();
      const usageMatch = text.match(/"usage"\s*:\s*\{[^}]+\}/);
      if (usageMatch) {
        try {
          const obj = JSON.parse(`{${usageMatch[0]}}`) as { usage?: UsageBlock };
          if (obj.usage) usage = obj.usage;
        } catch {
          /* ignore — partial chunk, will appear again */
        }
      }
    }

    reply.raw.end();
  } catch (err) {
    logger.error({ err, requestId, workerId: worker.id }, 'streaming proxy failed');
    inferenceErrorsTotal.inc({
      code: ErrorCode.WORKER_TIMEOUT,
      model: (body as { model: string }).model,
      region,
    });
    if (!reply.raw.headersSent) {
      reply
        .code(httpStatusForCode(ErrorCode.WORKER_TIMEOUT))
        .send(apiError(ErrorCode.WORKER_TIMEOUT, 'Upstream worker error.'));
    } else {
      // Emit a final SSE error frame and end.
      reply.raw.write(
        `data: ${JSON.stringify(apiError(ErrorCode.WORKER_TIMEOUT, 'Upstream worker error.'))}\n\n`,
      );
      reply.raw.end();
    }
  } finally {
    const totalMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const ttftMs = firstTokenNs ? Number(firstTokenNs - startNs) / 1e6 : null;
    const inputTokens = usage?.prompt_tokens ?? 0;
    const outputTokens = usage?.completion_tokens ?? 0;
    const billed = BigInt(
      costVnd({
        model: (body as { model: string }).model,
        inputTokens,
        outputTokens,
        priority,
      }),
    );
    recordUsage({
      id: requestId,
      tenantId: key.tenantId,
      apiKeyId: key.apiKeyId,
      workerId: worker.id,
      region,
      model: (body as { model: string }).model,
      priority,
      inputTokens,
      outputTokens,
      audioMinutesX1000: 0,
      costVnd: billed,
      ttftMs: ttftMs ? Math.round(ttftMs) : null,
      totalMs: Math.round(totalMs),
      statusCode: reply.statusCode,
      errorCode: reply.statusCode >= 400 ? String(reply.statusCode) : null,
      createdAt: new Date(),
    });
  }
}

// ── Non-streaming proxy ────────────────────────────────────────────────────
async function nonStreamingProxy(
  reply: FastifyReply,
  body: unknown,
  worker: Worker,
  region: RegionId,
  priority: 'realtime' | 'batch',
  requestId: string,
  key: NonNullable<FastifyRequest['apiKey']>,
  startNs: bigint,
): Promise<void> {
  let billed = 0n;
  let inputTokens = 0;
  let outputTokens = 0;
  let statusCode = 500;
  let errorCode: string | null = null;
  try {
    const upstream = await undiciRequest(`${worker.address}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId },
      body: JSON.stringify(body),
      bodyTimeout: 120_000,
      headersTimeout: 30_000,
    });
    statusCode = upstream.statusCode;

    const raw = await upstream.body.text();
    if (upstream.statusCode >= 400) {
      reply.code(upstream.statusCode);
      reply.header('content-type', upstream.headers['content-type'] ?? 'application/json');
      reply.send(raw);
      errorCode = String(upstream.statusCode);
      return;
    }

    const parsed = JSON.parse(raw) as {
      usage: { prompt_tokens: number; completion_tokens: number };
      [k: string]: unknown;
    };
    inputTokens = parsed.usage?.prompt_tokens ?? 0;
    outputTokens = parsed.usage?.completion_tokens ?? 0;
    billed = BigInt(
      costVnd({
        model: (body as { model: string }).model,
        inputTokens,
        outputTokens,
        priority,
      }),
    );

    const totalMs = Number(process.hrtime.bigint() - startNs) / 1e6;

    reply
      .header('X-Request-Id', requestId)
      .header('X-VNGPU-Worker-Id', worker.id)
      .header('Server-Timing', `total;dur=${totalMs.toFixed(1)}`)
      .send({
        ...parsed,
        vngpu: {
          region,
          worker_id: worker.id,
          ttft_ms: null,
          total_ms: Math.round(totalMs),
          cost_vnd: Number(billed),
        },
      });
  } catch (err) {
    logger.error({ err, requestId, workerId: worker.id }, 'non-streaming proxy failed');
    inferenceErrorsTotal.inc({
      code: ErrorCode.WORKER_TIMEOUT,
      model: (body as { model: string }).model,
      region,
    });
    reply
      .code(httpStatusForCode(ErrorCode.WORKER_TIMEOUT))
      .send(apiError(ErrorCode.WORKER_TIMEOUT, 'Upstream worker error.'));
    statusCode = httpStatusForCode(ErrorCode.WORKER_TIMEOUT);
    errorCode = ErrorCode.WORKER_TIMEOUT;
  } finally {
    const totalMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    recordUsage({
      id: requestId,
      tenantId: key.tenantId,
      apiKeyId: key.apiKeyId,
      workerId: worker.id,
      region,
      model: (body as { model: string }).model,
      priority,
      inputTokens,
      outputTokens,
      audioMinutesX1000: 0,
      costVnd: billed,
      ttftMs: null,
      totalMs: Math.round(totalMs),
      statusCode,
      errorCode,
      createdAt: new Date(),
    });
  }
}
