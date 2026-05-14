/**
 * Stable, machine-readable error codes returned in the OpenAI-compatible
 * `{ error: { code, message, type, param } }` envelope.
 *
 * Codes are stable across versions — clients pattern-match on them. Add new
 * codes; never repurpose old ones.
 */
export const ErrorCode = {
  // 4xx auth/permission
  AUTH_MISSING: 'auth_missing',
  AUTH_INVALID: 'auth_invalid',
  AUTH_REVOKED: 'auth_revoked',
  TENANT_SUSPENDED: 'tenant_suspended',

  // 4xx request
  MODEL_UNKNOWN: 'model_unknown',
  MODEL_UNAVAILABLE_IN_REGION: 'model_unavailable_in_region',
  CONTEXT_LENGTH_EXCEEDED: 'context_length_exceeded',
  INVALID_REQUEST: 'invalid_request',

  // 4xx quota
  RATE_LIMITED: 'rate_limited',
  QUOTA_EXCEEDED: 'quota_exceeded',
  CREDITS_EXHAUSTED: 'credits_exhausted',

  // 5xx infra
  NO_WORKER_AVAILABLE: 'no_worker_available',
  WORKER_TIMEOUT: 'worker_timeout',
  INTERNAL: 'internal_error',
} as const;

export type ErrorCodeT = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiError {
  error: {
    code: ErrorCodeT;
    message: string;
    type: 'invalid_request_error' | 'authentication_error' | 'rate_limit_error' | 'api_error';
    param: string | null;
  };
}

export function apiError(
  code: ErrorCodeT,
  message: string,
  param: string | null = null,
): ApiError {
  const type = (() => {
    switch (code) {
      case ErrorCode.AUTH_MISSING:
      case ErrorCode.AUTH_INVALID:
      case ErrorCode.AUTH_REVOKED:
      case ErrorCode.TENANT_SUSPENDED:
        return 'authentication_error';
      case ErrorCode.RATE_LIMITED:
      case ErrorCode.QUOTA_EXCEEDED:
      case ErrorCode.CREDITS_EXHAUSTED:
        return 'rate_limit_error';
      case ErrorCode.NO_WORKER_AVAILABLE:
      case ErrorCode.WORKER_TIMEOUT:
      case ErrorCode.INTERNAL:
        return 'api_error';
      default:
        return 'invalid_request_error';
    }
  })();
  return { error: { code, message, type, param } };
}

export function httpStatusForCode(code: ErrorCodeT): number {
  switch (code) {
    case ErrorCode.AUTH_MISSING:
    case ErrorCode.AUTH_INVALID:
    case ErrorCode.AUTH_REVOKED:
      return 401;
    case ErrorCode.TENANT_SUSPENDED:
      return 403;
    case ErrorCode.MODEL_UNKNOWN:
    case ErrorCode.MODEL_UNAVAILABLE_IN_REGION:
    case ErrorCode.CONTEXT_LENGTH_EXCEEDED:
    case ErrorCode.INVALID_REQUEST:
      return 400;
    case ErrorCode.RATE_LIMITED:
    case ErrorCode.QUOTA_EXCEEDED:
    case ErrorCode.CREDITS_EXHAUSTED:
      return 429;
    case ErrorCode.NO_WORKER_AVAILABLE:
      return 503;
    case ErrorCode.WORKER_TIMEOUT:
      return 504;
    case ErrorCode.INTERNAL:
    default:
      return 500;
  }
}
