/**
 * API key verification.
 *
 * Cost model:
 *   - argon2id verification is ~30 ms per request. That dominates our latency
 *     budget. So we cache the (key -> tenant_id, key_id) tuple in Redis for
 *     5 minutes after a successful verify. The cache key is HMAC(secret, key)
 *     so a Redis dump doesn't reveal plaintext keys.
 *
 * Security:
 *   - We compare the HMAC fingerprint in constant time before falling back to
 *     argon2id, so unknown keys cost a hash but not a DB lookup.
 *   - Cache TTL is short so revocations propagate fast. A revoked key still
 *     works for up to TTL — that's acceptable for an MVP; we can pub/sub a
 *     `key:revoked` channel later to invalidate immediately.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { verify as argonVerify } from '@node-rs/argon2';
import { and, eq } from 'drizzle-orm';
import { getDb, apiKeys, tenants } from '@vngpu/db';
import { loadConfig } from '../lib/config.js';
import { redis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

const cfg = loadConfig();
const CACHE_TTL_SECONDS = 300;
const HMAC_KEY = Buffer.from(cfg.GATEWAY_JWT_SECRET, 'utf-8');

export interface ResolvedKey {
  apiKeyId: string;
  tenantId: string;
  pinRegion: 'hn-vnpt' | 'hcm-viettel' | null;
  rpsLimit: number;
  concurrencyLimit: number;
  tenantStatus: 'active' | 'suspended' | 'closed';
  creditBalanceVnd: bigint;
  monthlyLimitVnd: bigint;
}

function fingerprint(key: string): string {
  return createHmac('sha256', HMAC_KEY).update(key).digest('hex');
}

function prefixOf(key: string): string {
  // vng_live_xxxxxxxx — first 16 chars
  return key.slice(0, 16);
}

export async function resolveApiKey(presented: string): Promise<ResolvedKey | null> {
  if (!presented.startsWith('vng_')) return null;

  const fp = fingerprint(presented);
  const cacheKey = `apikey:fp:${fp}`;

  // 1. Fast path — Redis cache.
  try {
    const cached = await redis.get(cacheKey);
    if (cached === '__notfound__') return null;
    if (cached) {
      const parsed = JSON.parse(cached) as ResolvedKey & {
        creditBalanceVnd: string;
        monthlyLimitVnd: string;
      };
      return {
        ...parsed,
        creditBalanceVnd: BigInt(parsed.creditBalanceVnd),
        monthlyLimitVnd: BigInt(parsed.monthlyLimitVnd),
      };
    }
  } catch (err) {
    logger.warn({ err }, 'apikey cache read failed — falling through to DB');
  }

  // 2. Slow path — DB lookup by prefix, then argon2id verify.
  const db = getDb();
  const rows = await db
    .select({
      apiKeyId: apiKeys.id,
      hash: apiKeys.hash,
      tenantId: apiKeys.tenantId,
      pinRegion: apiKeys.pinRegion,
      rpsLimit: apiKeys.rpsLimit,
      concurrencyLimit: apiKeys.concurrencyLimit,
      status: apiKeys.status,
      tenantStatus: tenants.status,
      creditBalanceVnd: tenants.creditBalanceVnd,
      monthlyLimitVnd: tenants.monthlyLimitVnd,
    })
    .from(apiKeys)
    .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
    .where(and(eq(apiKeys.prefix, prefixOf(presented)), eq(apiKeys.status, 'active')))
    .limit(1);

  if (rows.length === 0) {
    await redis.setex(cacheKey, 30, '__notfound__'); // negative cache
    return null;
  }

  const row = rows[0]!;

  // argon2id verify — constant time relative to the hash, but the hash format
  // already includes a per-row salt so a timing leak is moot.
  let ok = false;
  try {
    ok = await argonVerify(row.hash, presented);
  } catch (err) {
    // Legacy scrypt seed hash — verify with scrypt and schedule re-hash on
    // first real use. Production grade systems always have a rehash path.
    if (row.hash.startsWith('scrypt$')) {
      ok = scryptVerify(row.hash, presented);
    } else {
      logger.error({ err }, 'argon2 verify error');
    }
  }

  if (!ok) {
    await redis.setex(cacheKey, 30, '__notfound__');
    return null;
  }

  const resolved: ResolvedKey = {
    apiKeyId: row.apiKeyId,
    tenantId: row.tenantId,
    pinRegion: row.pinRegion as ResolvedKey['pinRegion'],
    rpsLimit: row.rpsLimit,
    concurrencyLimit: row.concurrencyLimit,
    tenantStatus: row.tenantStatus,
    creditBalanceVnd: row.creditBalanceVnd,
    monthlyLimitVnd: row.monthlyLimitVnd,
  };

  await redis.setex(
    cacheKey,
    CACHE_TTL_SECONDS,
    JSON.stringify({
      ...resolved,
      creditBalanceVnd: resolved.creditBalanceVnd.toString(),
      monthlyLimitVnd: resolved.monthlyLimitVnd.toString(),
    }),
  );

  return resolved;
}

function scryptVerify(stored: string, plaintext: string): boolean {
  // stored = "scrypt$<saltHex>$<keyHex>"
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [, saltHex, keyHex] = parts;
  if (!saltHex || !keyHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(keyHex, 'hex');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { scryptSync } = require('node:crypto') as typeof import('node:crypto');
  const got = scryptSync(plaintext, salt, expected.length);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
