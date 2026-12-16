import { describe, expect, it } from 'vitest';
import {
  MAX_OBJECTIVE_CHARS,
  step6ModelPromptChars,
  step6ReservedInputTokens,
} from '../src/live-planner.js';

describe('step6 objective clip (G1 modest cap)', () => {
  it('clips objectives at 3,000 characters and reserves spend for exactly that', () => {
    expect(MAX_OBJECTIVE_CHARS).toBe(3000);
    const base = step6ModelPromptChars('');
    expect(step6ModelPromptChars('x'.repeat(5000)) - base).toBe(3000);
    expect(step6ModelPromptChars('x'.repeat(2000)) - base).toBe(2000);
    const r0 = step6ReservedInputTokens('');
    expect(step6ReservedInputTokens('x'.repeat(5000)) - r0).toBe(3000);
    expect(step6ReservedInputTokens('x'.repeat(1500)) - r0).toBe(1500);
  });
});
