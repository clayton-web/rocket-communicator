import { defineConfig } from 'vitest/config';

/** Runs in the S2 isolation job. The default db test run excludes this file. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/s2-harness-import.test.ts', '__tests__/s2-cycle-integration.test.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
