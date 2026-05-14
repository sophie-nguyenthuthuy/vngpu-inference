import pino from 'pino';
import { loadConfig } from './config.js';

const cfg = loadConfig();

// Build options conditionally so `exactOptionalPropertyTypes` doesn't choke
// on `transport: undefined` — pino's typings don't accept the literal undefined.
const baseOpts = {
  level: cfg.GATEWAY_LOG_LEVEL,
  base: {
    service: 'vngpu-gateway',
    region: cfg.GATEWAY_REGION,
    env: cfg.NODE_ENV,
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-vngpu-worker-token"]',
      '*.password',
      '*.apiKey',
      '*.token',
    ],
    censor: '[redacted]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
};

export const logger =
  cfg.NODE_ENV === 'development'
    ? pino({
        ...baseOpts,
        transport: {
          target: 'pino-pretty',
          options: { translateTime: 'SYS:HH:MM:ss.l', singleLine: true },
        },
      })
    : pino(baseOpts);
