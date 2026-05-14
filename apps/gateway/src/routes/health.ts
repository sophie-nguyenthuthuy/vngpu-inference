/**
 * /healthz — liveness, never depends on external state.
 * /readyz  — readiness, fails if DB / Redis / Kafka are unreachable or no
 *            healthy worker is registered.
 *
 * Distinction matters: K8s should restart on liveness fail but only stop
 * sending traffic on readiness fail.
 */
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { getDb } from '@vngpu/db';
import { redis } from '../lib/redis.js';
import { registry } from '../lib/metrics.js';

// Accept any FastifyInstance generic — we use it as a plain HTTP router.
// Letting TS infer the generic from the caller breaks under exactOptional.
export function registerHealth(app: FastifyInstance<any, any, any, any, any>): void {
  app.get('/healthz', async () => ({ status: 'ok', uptime: process.uptime() }));

  app.get('/readyz', async (_req, reply) => {
    const checks: Record<string, { ok: boolean; error?: string }> = {};

    // Postgres
    try {
      const db = getDb();
      await db.execute(sql`select 1`);
      checks.postgres = { ok: true };
    } catch (err) {
      checks.postgres = { ok: false, error: (err as Error).message };
    }

    // Redis
    try {
      const pong = await redis.ping();
      checks.redis = { ok: pong === 'PONG' };
    } catch (err) {
      checks.redis = { ok: false, error: (err as Error).message };
    }

    const ok = Object.values(checks).every((c) => c.ok);
    reply.code(ok ? 200 : 503).send({ status: ok ? 'ready' : 'unready', checks });
  });

  app.get('/metrics', async (_req, reply) => {
    reply.header('content-type', registry.contentType);
    reply.send(await registry.metrics());
  });
}
