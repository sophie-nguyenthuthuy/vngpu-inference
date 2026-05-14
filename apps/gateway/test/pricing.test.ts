import { describe, it, expect } from 'vitest';
import { costVnd, MODELS } from '@vngpu/shared';

describe('costVnd', () => {
  it('charges input and output separately at the per-1k rate', () => {
    const cost = costVnd({
      model: 'llama-3.1-8b-vn',
      inputTokens: 1_000,
      outputTokens: 1_000,
    });
    // 120 + 360 = 480
    expect(cost).toBe(480);
  });

  it('rounds to the nearest đồng', () => {
    // 500 input * (120 / 1000) = 60 ; 500 output * (360 / 1000) = 180 → 240
    const cost = costVnd({
      model: 'llama-3.1-8b-vn',
      inputTokens: 500,
      outputTokens: 500,
    });
    expect(cost).toBe(240);
  });

  it('applies the batch multiplier', () => {
    const realtime = costVnd({
      model: 'llama-3.1-8b-vn',
      inputTokens: 1_000,
      outputTokens: 1_000,
    });
    const batch = costVnd({
      model: 'llama-3.1-8b-vn',
      inputTokens: 1_000,
      outputTokens: 1_000,
      priority: 'batch',
    });
    expect(batch).toBeLessThan(realtime);
    expect(batch).toBe(Math.round(realtime * MODELS['llama-3.1-8b-vn']!.batchMultiplier));
  });

  it('throws on unknown models', () => {
    expect(() =>
      costVnd({ model: 'nonexistent', inputTokens: 1, outputTokens: 1 }),
    ).toThrow(/unknown model/);
  });

  it('handles whisper audio minutes', () => {
    const cost = costVnd({
      model: 'whisper-large-v3',
      inputTokens: 0,
      outputTokens: 0,
      audioMinutes: 5,
    });
    // 5 * 400 = 2000
    expect(cost).toBe(2000);
  });
});
