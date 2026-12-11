import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@aicaa/domain': path.resolve(root, '../domain/src/index.ts'),
      '@aicaa/rocket-core': path.resolve(root, '../rocket-core/src/index.ts'),
      '@aicaa/s2-action/owner': path.resolve(root, '../s2-action/src/owner.ts'),
      '@aicaa/s2-action': path.resolve(root, '../s2-action/src/index.ts'),
      '@aicaa/db/testing': path.resolve(root, '../db/src/testing.ts'),
      '@aicaa/db': path.resolve(root, '../db/src/index.ts'),
    },
  },
});
