/**
 * Strict env parsing. We fail loudly at boot rather than fall back silently —
 * a misconfigured production gateway should refuse to start, not silently use
 * a dev secret.
 */
import { z } from 'zod';
import { isRegion, type RegionId } from '@vngpu/shared';

const schema = z.object({
  GATEWAY_PORT: z.coerce.number().int().positive().default(8080),
  GATEWAY_BIND: z.string().default('0.0.0.0'),
  GATEWAY_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  GATEWAY_REGION: z.string().refine(isRegion, 'must be a known region'),
  GATEWAY_PUBLIC_URL: z.string().url(),
  GATEWAY_JWT_SECRET: z.string().min(32),
  GATEWAY_TRUSTED_PROXIES: z.string().default('127.0.0.1/32'),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  REDIS_PREFIX: z.string().default('vngpu:'),

  KAFKA_BROKERS: z.string(),
  KAFKA_USAGE_TOPIC: z.string().default('vngpu.usage.v1'),
  KAFKA_CLIENT_ID: z.string().default('vngpu-gateway'),

  /**
   * Shared bearer token workers use to register. Rotated quarterly. In prod
   * this is replaced by mTLS + SPIFFE IDs; the secret remains as a fallback
   * for ops-bootstrapping new clusters.
   */
  WORKER_GATEWAY_TOKEN: z.string().min(16),

  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type Config = z.infer<typeof schema> & { GATEWAY_REGION: RegionId };

let cached: Config | undefined;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (cached) return cached;
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Print the full error tree so the operator can see every missing var.
    console.error('Invalid configuration:');
    for (const issue of parsed.error.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }
  cached = parsed.data as Config;
  return cached;
}
