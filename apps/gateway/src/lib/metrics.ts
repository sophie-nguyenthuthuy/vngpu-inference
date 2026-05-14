/**
 * Prometheus metrics. Exposed at /metrics.
 *
 * Naming: <subsystem>_<noun>_<unit>. Histograms end in `_seconds` or `_bytes`.
 * Labels are kept low-cardinality — never include tenant id or api key id.
 */
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: 'vngpu_gateway_' });

export const httpRequestsTotal = new Counter({
  name: 'vngpu_gateway_http_requests_total',
  help: 'HTTP requests handled by the gateway.',
  labelNames: ['method', 'route', 'status', 'region'] as const,
  registers: [registry],
});

export const httpDurationSeconds = new Histogram({
  name: 'vngpu_gateway_http_duration_seconds',
  help: 'HTTP request duration (total).',
  labelNames: ['method', 'route', 'status', 'region'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  registers: [registry],
});

export const inferenceTtftSeconds = new Histogram({
  name: 'vngpu_gateway_inference_ttft_seconds',
  help: 'Time-to-first-token for streaming chat completions.',
  labelNames: ['model', 'priority', 'region'] as const,
  // Tight buckets around our SLO of 80ms p50 / 180ms p99
  buckets: [0.02, 0.04, 0.06, 0.08, 0.12, 0.18, 0.25, 0.5, 1, 2, 5],
  registers: [registry],
});

export const inferenceTokensTotal = new Counter({
  name: 'vngpu_gateway_inference_tokens_total',
  help: 'Tokens billed.',
  labelNames: ['model', 'direction', 'priority', 'region'] as const,
  registers: [registry],
});

export const inferenceErrorsTotal = new Counter({
  name: 'vngpu_gateway_inference_errors_total',
  help: 'Failed inference requests, by error code.',
  labelNames: ['code', 'model', 'region'] as const,
  registers: [registry],
});

export const workersHealthy = new Gauge({
  name: 'vngpu_gateway_workers_healthy',
  help: 'Workers in rotation, by model and region.',
  labelNames: ['model', 'region', 'gpu_kind'] as const,
  registers: [registry],
});

export const rateLimitDropsTotal = new Counter({
  name: 'vngpu_gateway_rate_limit_drops_total',
  help: 'Requests rejected for rate-limit / quota / credits.',
  labelNames: ['reason', 'region'] as const,
  registers: [registry],
});
