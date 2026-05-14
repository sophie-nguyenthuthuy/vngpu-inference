/**
 * Pricing table — VND per 1,000 tokens.
 *
 * Authoritative source of truth. Loaded by the gateway at startup and reloadable
 * on SIGHUP. Changing prices is therefore a config push, not a deploy.
 *
 * Pricing decisions:
 *   - Quoted in VND because customers invoice in VND. USD conversion lives in
 *     the billing service and uses the daily SBV reference rate.
 *   - Input/output separated. Output tokens cost ~3x input because that is what
 *     drives GPU compute on autoregressive decode.
 *   - `batchMultiplier` lets us run lower-priority traffic at off-peak rates
 *     without changing the main table.
 */

export type ModelTier = 'realtime' | 'standard' | 'large';

export interface ModelPricing {
  /** Model id used in OpenAI-compatible `model` field. */
  readonly id: string;
  /** Human-facing name. */
  readonly name: string;
  /** Backing engine — vllm | whisper | embedding. */
  readonly engine: 'vllm' | 'whisper' | 'embedding';
  readonly tier: ModelTier;
  /** Context window in tokens. */
  readonly contextWindow: number;
  /** VND per 1,000 input tokens. */
  readonly inputVndPer1k: number;
  /** VND per 1,000 output tokens. `null` for embedding/whisper. */
  readonly outputVndPer1k: number | null;
  /** For whisper: VND per audio minute. */
  readonly audioVndPerMinute?: number;
  /** Multiplier applied when `X-VNGPU-Priority: batch` is set. */
  readonly batchMultiplier: number;
}

export const MODELS: Readonly<Record<string, ModelPricing>> = Object.freeze({
  'llama-3.1-8b-vn': {
    id: 'llama-3.1-8b-vn',
    name: 'Llama 3.1 8B (Vietnamese fine-tune)',
    engine: 'vllm',
    tier: 'realtime',
    contextWindow: 32_768,
    inputVndPer1k: 120,
    outputVndPer1k: 360,
    batchMultiplier: 0.4,
  },
  'qwen2.5-7b-vn': {
    id: 'qwen2.5-7b-vn',
    name: 'Qwen 2.5 7B (Vietnamese fine-tune)',
    engine: 'vllm',
    tier: 'realtime',
    contextWindow: 32_768,
    inputVndPer1k: 120,
    outputVndPer1k: 360,
    batchMultiplier: 0.4,
  },
  'phogpt-4b-chat': {
    id: 'phogpt-4b-chat',
    name: 'PhoGPT 4B Chat',
    engine: 'vllm',
    tier: 'realtime',
    contextWindow: 8_192,
    inputVndPer1k: 60,
    outputVndPer1k: 180,
    batchMultiplier: 0.4,
  },
  'llama-3.1-70b-vn': {
    id: 'llama-3.1-70b-vn',
    name: 'Llama 3.1 70B (Vietnamese fine-tune)',
    engine: 'vllm',
    tier: 'large',
    contextWindow: 32_768,
    inputVndPer1k: 900,
    outputVndPer1k: 2_700,
    batchMultiplier: 0.4,
  },
  'whisper-large-v3': {
    id: 'whisper-large-v3',
    name: 'Whisper Large v3',
    engine: 'whisper',
    tier: 'standard',
    contextWindow: 0,
    inputVndPer1k: 0,
    outputVndPer1k: null,
    audioVndPerMinute: 400,
    batchMultiplier: 0.4,
  },
  'bge-m3-vi': {
    id: 'bge-m3-vi',
    name: 'BGE-M3 (Vietnamese embedding)',
    engine: 'embedding',
    tier: 'standard',
    contextWindow: 8_192,
    inputVndPer1k: 30,
    outputVndPer1k: null,
    batchMultiplier: 0.4,
  },
  stub: {
    id: 'stub',
    name: 'Stub (dev only)',
    engine: 'vllm',
    tier: 'realtime',
    contextWindow: 4_096,
    inputVndPer1k: 0,
    outputVndPer1k: 0,
    batchMultiplier: 1,
  },
});

/**
 * Compute the VND cost of a single request.
 * Pure function — easy to unit test against fixture vectors.
 */
export function costVnd(opts: {
  model: string;
  inputTokens: number;
  outputTokens: number;
  audioMinutes?: number;
  priority?: 'realtime' | 'batch';
}): number {
  const m = MODELS[opts.model];
  if (!m) throw new Error(`unknown model: ${opts.model}`);

  let cost = (opts.inputTokens / 1000) * m.inputVndPer1k;
  if (m.outputVndPer1k != null) {
    cost += (opts.outputTokens / 1000) * m.outputVndPer1k;
  }
  if (m.audioVndPerMinute != null && opts.audioMinutes) {
    cost += opts.audioMinutes * m.audioVndPerMinute;
  }
  if (opts.priority === 'batch') {
    cost *= m.batchMultiplier;
  }
  // Round to the nearest dong; we don't fractionalize currency.
  return Math.round(cost);
}
