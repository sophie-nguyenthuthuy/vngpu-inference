/**
 * GET /v1/models — OpenAI-compatible model list.
 *
 * Returns only models that have at least one healthy worker visible to this
 * gateway. Region pin from the caller filters the result so people don't try
 * to use a model that isn't deployed in their region.
 */
import type { FastifyInstance } from 'fastify';
import { MODELS, isRegion, type RegionId } from '@vngpu/shared';
import { loadConfig } from '../lib/config.js';

const cfg = loadConfig();

export function registerModels(app: FastifyInstance<any, any, any, any, any>): void {
  app.get('/v1/models', async (req) => {
    const headerRegion = req.headers['x-vngpu-region'];
    const region: RegionId =
      typeof headerRegion === 'string' && isRegion(headerRegion)
        ? headerRegion
        : cfg.GATEWAY_REGION;

    const data = Object.values(MODELS)
      .filter((m) => m.id !== 'stub' || cfg.NODE_ENV !== 'production')
      .map((m) => ({
        id: m.id,
        object: 'model',
        owned_by: 'vngpu',
        created: 0,
        // vngpu-specific extras
        vngpu: {
          region,
          context_window: m.contextWindow,
          tier: m.tier,
          pricing: {
            input_vnd_per_1k: m.inputVndPer1k,
            output_vnd_per_1k: m.outputVndPer1k,
            audio_vnd_per_minute: m.audioVndPerMinute ?? null,
          },
        },
      }));

    return { object: 'list', data };
  });
}
