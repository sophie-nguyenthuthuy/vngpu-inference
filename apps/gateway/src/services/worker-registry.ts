/**
 * Worker registry — in-memory cache of healthy workers per (model, region),
 * backed by the `workers` table and refreshed every 2s.
 *
 * Why not just query Postgres on every request? p99 of a Postgres round-trip
 * in the same rack is ~1.5ms but the LISTEN/NOTIFY path is sub-ms, and a
 * heartbeat check against an in-memory map is sub-microsecond. The gateway's
 * p99 TTFT budget is 180ms — we want to spend almost none of it on routing.
 *
 * Routing policy:
 *   - Filter by (model, region, !draining, heartbeat fresh).
 *   - Pick least-loaded worker (inflight requests per worker, tracked in mem).
 *   - On tie, pick at random — avoids thundering herds against a worker that
 *     just came online with zero load.
 */
import { lt, eq, and, sql } from 'drizzle-orm';
import { getDb, workers as workersTable } from '@vngpu/db';
import type { RegionId } from '@vngpu/shared';
import { logger } from '../lib/logger.js';
import { workersHealthy } from '../lib/metrics.js';

const HEARTBEAT_STALE_MS = 30_000;
const REFRESH_INTERVAL_MS = 2_000;

export interface Worker {
  id: string;
  region: RegionId;
  model: string;
  address: string;
  gpuKind: string;
  maxConcurrency: number;
}

interface InternalWorker extends Worker {
  inflight: number;
}

let cache: Map<string, InternalWorker[]> = new Map(); // key = `${model}|${region}`
let refreshTimer: NodeJS.Timeout | undefined;

function cacheKey(model: string, region: RegionId): string {
  return `${model}|${region}`;
}

export async function refreshWorkers(): Promise<void> {
  const db = getDb();
  // postgres-js 3.4.x throws ERR_INVALID_ARG_TYPE when a Date is interpolated
  // into a raw `sql\`\`` fragment (drizzle's bound-parameter path serializes
  // Date, but the raw-sql path hands the value straight to the driver, which
  // does `Buffer.byteLength(date)` and explodes). Convert to ISO string —
  // Postgres parses ISO-8601 into `timestamptz` natively and the comparison
  // semantics are identical.
  const staleBefore = new Date(Date.now() - HEARTBEAT_STALE_MS).toISOString();
  const rows = await db
    .select()
    .from(workersTable)
    .where(and(eq(workersTable.draining, false), sql`${workersTable.lastHeartbeatAt} > ${staleBefore}`));

  const next = new Map<string, InternalWorker[]>();
  const gauges = new Map<string, number>(); // for prom

  for (const row of rows) {
    const w: InternalWorker = {
      id: row.id,
      region: row.region as RegionId,
      model: row.model,
      address: row.address,
      gpuKind: row.gpuKind,
      maxConcurrency: row.maxConcurrency,
      // Preserve inflight if the worker was already in the cache; new workers
      // start at 0. This avoids a routing storm right after a refresh.
      inflight:
        cache.get(cacheKey(row.model, row.region as RegionId))?.find((c) => c.id === row.id)
          ?.inflight ?? 0,
    };
    const k = cacheKey(w.model, w.region);
    const list = next.get(k) ?? [];
    list.push(w);
    next.set(k, list);

    const gk = `${w.model}|${w.region}|${w.gpuKind}`;
    gauges.set(gk, (gauges.get(gk) ?? 0) + 1);
  }

  cache = next;

  // Reset gauges. We rebuild them on every refresh so workers that disappear
  // also disappear from prom.
  workersHealthy.reset();
  for (const [k, count] of gauges.entries()) {
    const [model, region, gpu_kind] = k.split('|') as [string, RegionId, string];
    workersHealthy.set({ model, region, gpu_kind }, count);
  }
}

export function startWorkerRegistry(): void {
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    refreshWorkers().catch((err) => logger.error({ err }, 'worker registry refresh failed'));
  }, REFRESH_INTERVAL_MS);
  refreshTimer.unref();
}

export function stopWorkerRegistry(): void {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = undefined;
}

/** Pick the least-loaded healthy worker for (model, region). */
export function pickWorker(model: string, region: RegionId): Worker | null {
  const candidates = cache.get(cacheKey(model, region));
  if (!candidates || candidates.length === 0) return null;

  let best: InternalWorker | undefined;
  let bestLoad = Infinity;
  // Tied workers — gather then pick one at random.
  const tied: InternalWorker[] = [];
  for (const w of candidates) {
    if (w.inflight >= w.maxConcurrency) continue;
    if (w.inflight < bestLoad) {
      best = w;
      bestLoad = w.inflight;
      tied.length = 0;
      tied.push(w);
    } else if (w.inflight === bestLoad) {
      tied.push(w);
    }
  }
  if (!best) return null;
  return tied[Math.floor(Math.random() * tied.length)]!;
}

export function incInflight(workerId: string): void {
  for (const list of cache.values()) {
    const w = list.find((x) => x.id === workerId);
    if (w) {
      w.inflight += 1;
      return;
    }
  }
}

export function decInflight(workerId: string): void {
  for (const list of cache.values()) {
    const w = list.find((x) => x.id === workerId);
    if (w) {
      w.inflight = Math.max(0, w.inflight - 1);
      return;
    }
  }
}
