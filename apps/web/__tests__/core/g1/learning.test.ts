import { describe, expect, it } from 'vitest';
import { isG1LearningEnabled } from '@/lib/core/g1/learning';

describe('G1 operational learning flag', () => {
  it('is off unless explicitly enabled', () => {
    const previous = process.env.CORE_G1_LEARNING;
    try {
      delete process.env.CORE_G1_LEARNING;
      expect(isG1LearningEnabled()).toBe(false);
      process.env.CORE_G1_LEARNING = 'TRUE';
      expect(isG1LearningEnabled()).toBe(false);
      process.env.CORE_G1_LEARNING = 'true';
      expect(isG1LearningEnabled()).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.CORE_G1_LEARNING;
      else process.env.CORE_G1_LEARNING = previous;
    }
  });
});
