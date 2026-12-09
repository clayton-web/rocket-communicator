import baseConfig from '@aicaa/eslint-config/next';

/** @type {import('eslint').Linter.Config[]} */
const config = [
  {
    ignores: ['dist/**', 'node_modules/**', '.runtime/**', '**/*.d.ts'],
  },
  ...baseConfig,
  {
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
];

export default config;
