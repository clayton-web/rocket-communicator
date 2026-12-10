import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    exclude: ['__tests__/s2-harness-import.test.ts', '__tests__/s2-cycle-integration.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
