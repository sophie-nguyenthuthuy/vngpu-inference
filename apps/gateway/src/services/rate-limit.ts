/**
 * Per-tenant rate limiting using a sliding-window counter in Redis.
 *
 * We use a Lua script so the increment-and-check is atomic. The alternative
 * (GET, compare, INCR) has a race that lets 2x the configured RPS through
 * during spikes — which is exactly when limits matter.
 */
import { redis } from '../lib/redis.js';

const SLIDING_WINDOW_LUA = `
  local key   = KEYS[1]
  local now   = tonumber(ARGV[1])
  local win   = tonumber(ARGV[2])
  local limit = tonumber(ARGV[3])
  redis.call('ZREMRANGEBYSCORE', key, 0, now - win)
  local count = redis.call('ZCARD', key)
  if count >= limit then
    return { 0, count }
  end
  redis.call('ZADD', key, now, now .. ':' .. math.random())
  redis.call('PEXPIRE', key, win)
  return { 1, count + 1 }
`;

let scriptSha: string | undefined;

async function getScriptSha(): Promise<string> {
  if (scriptSha) return scriptSha;
  scriptSha = (await redis.script('LOAD', SLIDING_WINDOW_LUA)) as string;
  return scriptSha;
}

/**
 * @returns { allowed, count } — count is the number of requests now in the window.
 */
export async function check(
  key: string,
  windowMs: number,
  limit: number,
): Promise<{ allowed: boolean; count: number }> {
  if (limit <= 0) return { allowed: true, count: 0 };

  const now = Date.now();
  let result: [number, number];
  try {
    const sha = await getScriptSha();
    result = (await redis.evalsha(sha, 1, key, now, windowMs, limit)) as [number, number];
  } catch (err: unknown) {
    // NOSCRIPT — Redis was flushed. Reload and retry once.
    if (err instanceof Error && /NOSCRIPT/.test(err.message)) {
      scriptSha = undefined;
      const sha = await getScriptSha();
      result = (await redis.evalsha(sha, 1, key, now, windowMs, limit)) as [number, number];
    } else {
      // Fail open: Redis is down, but we'd rather serve traffic than 500.
      // Alerts will fire from prom metrics; SREs decide whether to disable
      // rate limit entirely or to fail closed.
      return { allowed: true, count: 0 };
    }
  }
  return { allowed: result[0] === 1, count: result[1] };
}
