/**
 * Internal worker control plane.
 *
 * /internal/workers/register  POST  — worker calls this on startup
 * /internal/workers/heartbeat POST  — every 5s
 * /internal/workers/drain     POST  — graceful shutdown
 *
 * In production these endpoints are reachable only over the cluster's
 * private network and require mTLS with a SPIFFE identity. As a defense in
 * depth, they also require the shared `WORKER_GATEWAY_TOKEN`.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { getDb, workers } from '@vngpu/db';
import { isRegion } from '@vngpu/shared';
import { loadConfig } from '../lib/config.js';
import { logger } from '../lib/logger.js';
import { refreshWorkers } from '../services/worker-registry.js';

const cfg = loadConfig();

function requireWorkerAuth(token: string | undefined): boolean {
  if (!token) return false;
  // Constant time compare — naive equality leaks length.
  const a = Buffer.from(token);
  const b = Buffer.from(cfg.WORKER_GATEWAY_TOKEN);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

const registerSchema = z.object({
  id: z.string().min(1),
  region: z.string().refine(isRegion),
  address: z.string().url(),
  model: z.string().min(1),
  gpu_kind: z.string(),
  max_batch: z.number().int().positive().default(32),
  max_concurrency: z.number().int().positive().default(64),
});

const heartbeatSchema = z.object({
  id: z.string().min(1),
});

export function registerInternalWorkers(app: FastifyInstance<any, any, any, any, any>): void {
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/internal/')) return;
    const token = req.headers['x-vngpu-worker-token'];
    if (!requireWorkerAuth(typeof token === 'string' ? token : undefined)) {
      reply.code(401).send({ error: 'unauthorized' });
      return reply;
    }
  });

  app.post('/internal/workers/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: parsed.error.issues });
      return;
    }
    const b = parsed.data;
    const db = getDb();
    await db
      .insert(workers)
      .values({
        id: b.id,
        region: b.region as 'hn-vnpt' | 'hcm-viettel',
        address: b.address,
        model: b.model,
        gpuKind: b.gpu_kind,
        maxBatch: b.max_batch,
        maxConcurrency: b.max_concurrency,
        lastHeartbeatAt: new Date(),
        draining: false,
      })
      .onConflictDoUpdate({
        target: workers.id,
        set: {
          region: b.region as 'hn-vnpt' | 'hcm-viettel',
          address: b.address,
          model: b.model,
          gpuKind: b.gpu_kind,
          maxBatch: b.max_batch,
          maxConcurrency: b.max_concurrency,
          lastHeartbeatAt: new Date(),
          draining: false,
        },
      });

    logger.info({ workerId: b.id, model: b.model, region: b.region }, 'worker registered');
    // Refresh registry immediately so the worker is in rotation on next request.
    void refreshWorkers();
    reply.code(204).send();
  });

  app.post('/internal/workers/heartbeat', async (req, reply) => {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: parsed.error.issues });
      return;
    }
    const db = getDb();
    await db
      .update(workers)
      .set({ lastHeartbeatAt: new Date() })
      .where(eq(workers.id, parsed.data.id));
    reply.code(204).send();
  });

  app.post('/internal/workers/drain', async (req, reply) => {
    const parsed = heartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400).send({ error: parsed.error.issues });
      return;
    }
    const db = getDb();
    await db.update(workers).set({ draining: true }).where(eq(workers.id, parsed.data.id));
    logger.info({ workerId: parsed.data.id }, 'worker draining');
    void refreshWorkers();
    reply.code(204).send();
  });
}
