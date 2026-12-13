import { describe, expect, it } from 'vitest';

import { maxReservationNano, NANO_PER_USD } from '../src/pricing.js';

describe('step 6 reservation', () => {
  it('prices uncached input plus the output cap, times concurrency and retries', () => {
    const priced = maxReservationNano({
      provider: 'openai',
      model: 'gpt-6.2-sol',
      inputTokens: 1_000,
      maxOutputTokens: 100,
      concurrency: 2,
      retries: 3,
    });
    const oneCall = 1_000 * 2_000 + 100 * 10_000;
    expect(priced.nano).toBe(oneCall * 2 * 3);
    expect(priced.nano).toBeLessThan(2.4 * NANO_PER_USD);
  });

  it('refuses an unknown model instead of using the gpt-6.2-sol rate', () => {
    expect(() =>
      maxReservationNano({
        provider: 'openai',
        model: 'other',
        inputTokens: 1,
        maxOutputTokens: 1,
        concurrency: 1,
        retries: 1,
      }),
    ).toThrow('unpriced');
  });
});
