import { Redis } from 'ioredis';
import { loadConfig } from './config.js';
import { logger } from './logger.js';

const cfg = loadConfig();

export const redis = new Redis(cfg.REDIS_URL, {
  keyPrefix: cfg.REDIS_PREFIX,
  // Don't fail health checks on transient Redis hiccups. The gateway can
  // function (degraded) without Redis — rate limit fails open, cache misses.
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  lazyConnect: false,
});

redis.on('error', (err: Error) => logger.error({ err }, 'redis error'));
redis.on('reconnecting', () => logger.warn('redis reconnecting'));
redis.on('ready', () => logger.info('redis ready'));
