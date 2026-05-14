import pino from 'pino';
import { loadConfig } from './config.js';

const cfg = loadConfig();

export const logger = pino({
  level: cfg.GATEWAY_LOG_LEVEL,
  base: {
    service: 'vngpu-gateway',
    region: cfg.GATEWAY_REGION,
    env: cfg.NODE_ENV,
  },
  // Redact secrets — defence in depth even though we try not to log them.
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
  transport:
    cfg.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l', singleLine: true } }
      : undefined,
});
