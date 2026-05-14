import fp from 'fastify-plugin';
import type { FastifyPluginAsync } from 'fastify';
import { httpDurationSeconds, httpRequestsTotal } from '../lib/metrics.js';
import { loadConfig } from '../lib/config.js';

const plugin: FastifyPluginAsync = async (app) => {
  const cfg = loadConfig();

  // High-res start timestamp for accurate latency.
  app.addHook('onRequest', async (req) => {
    (req as unknown as { _startNs: bigint })._startNs = process.hrtime.bigint();
  });

  app.addHook('onResponse', async (req, reply) => {
    const startNs = (req as unknown as { _startNs?: bigint })._startNs;
    if (!startNs) return;
    const durSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    // Use routerPath (template) not the concrete url, so cardinality is bounded.
    const route = req.routeOptions?.url ?? 'unknown';
    const labels = {
      method: req.method,
      route,
      status: String(reply.statusCode),
      region: cfg.GATEWAY_REGION,
    };
    httpRequestsTotal.inc(labels);
    httpDurationSeconds.observe(labels, durSec);
  });
};

export default fp(plugin, { name: 'observability' });
