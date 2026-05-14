import fp from 'fastify-plugin';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { apiError, ErrorCode, httpStatusForCode } from '@vngpu/shared';
import { resolveApiKey, type ResolvedKey } from '../services/api-keys.js';

declare module 'fastify' {
  interface FastifyRequest {
    apiKey?: ResolvedKey;
  }
}

function extractBearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h || typeof h !== 'string') return null;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1]!.trim() : null;
}

const plugin: FastifyPluginAsync = async (app) => {
  app.decorateRequest('apiKey', undefined);

  app.addHook('onRequest', async (req, reply) => {
    // Public endpoints don't require auth.
    const url = req.url.split('?')[0]!;
    if (
      url === '/healthz' ||
      url === '/readyz' ||
      url === '/metrics' ||
      url.startsWith('/internal/') // mTLS-protected separately
    ) {
      return;
    }

    const token = extractBearer(req);
    if (!token) {
      reply
        .code(httpStatusForCode(ErrorCode.AUTH_MISSING))
        .send(apiError(ErrorCode.AUTH_MISSING, 'Authorization header missing.'));
      return reply;
    }

    const key = await resolveApiKey(token);
    if (!key) {
      reply
        .code(httpStatusForCode(ErrorCode.AUTH_INVALID))
        .send(apiError(ErrorCode.AUTH_INVALID, 'Invalid API key.'));
      return reply;
    }

    if (key.tenantStatus !== 'active') {
      reply
        .code(httpStatusForCode(ErrorCode.TENANT_SUSPENDED))
        .send(
          apiError(
            ErrorCode.TENANT_SUSPENDED,
            'Account is suspended. Please contact billing@vngpu.vn.',
          ),
        );
      return reply;
    }

    req.apiKey = key;
  });
};

export default fp(plugin, { name: 'auth' });
