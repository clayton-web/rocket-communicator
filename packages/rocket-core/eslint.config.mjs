import baseConfig from '@aicaa/eslint-config/next';
import { internalPackageAllowlist } from './boundary-policy.mjs';

if (internalPackageAllowlist.length !== 0) {
  throw new Error(
    'The rocket-core internal package allowlist must stay empty. A non-empty allowlist is outside this phase.',
  );
}

/**
 * Flat config replaces rule options instead of merging them.
 * This object is the complete restriction set for src, applied after the preset.
 */
const sourceBoundary = {
  files: ['src/**/*.ts'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: '^(?!\\.{1,2}/)',
            message:
              'Only relative imports inside src are allowed. The internal package allowlist is empty.',
          },
          {
            regex: '(^|/)\\.\\.(/|$)',
            message: 'Relative imports must not leave src.',
          },
        ],
      },
    ],
    'no-restricted-globals': [
      'error',
      { name: 'process', message: 'process is forbidden in rocket-core src.' },
      { name: 'fetch', message: 'fetch is forbidden in rocket-core src.' },
      { name: 'setTimeout', message: 'Timers are forbidden in rocket-core src.' },
      { name: 'setInterval', message: 'Timers are forbidden in rocket-core src.' },
      { name: 'setImmediate', message: 'Timers are forbidden in rocket-core src.' },
      { name: 'console', message: 'console is forbidden in rocket-core src.' },
      { name: 'crypto', message: 'crypto is forbidden in rocket-core src.' },
    ],
    'no-restricted-syntax': [
      'error',
      {
        selector: "CallExpression[callee.name='fetch']",
        message: 'fetch is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.name='setTimeout']",
        message: 'Timers are forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.name='setInterval']",
        message: 'Timers are forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.name='setImmediate']",
        message: 'Timers are forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
        message: 'Math.random is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.object.name='crypto']",
        message: 'crypto is forbidden in rocket-core src.',
      },
      {
        selector: "MemberExpression[object.name='crypto']",
        message: 'crypto is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
        message: 'Date.now is forbidden in rocket-core src.',
      },
      {
        selector:
          "CallExpression[callee.computed=true][callee.object.name='Date'][callee.property.value='now']",
        message: 'Date.now is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.object.name='globalThis'][callee.property.name='fetch']",
        message: 'fetch is forbidden in rocket-core src.',
      },
      {
        selector:
          "MemberExpression[object.object.name='globalThis'][object.property.name='process'][property.name='env']",
        message: 'process is forbidden in rocket-core src.',
      },
      {
        selector:
          "CallExpression[callee.object.name='Reflect'][callee.property.name='construct'][arguments.0.name='Date'][arguments.1.elements.length=0]",
        message: 'new Date() with no arguments is forbidden in rocket-core src.',
      },
      {
        selector: "NewExpression[callee.name='Date'][arguments.length=0]",
        message: 'new Date() with no arguments is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.object.name='console']",
        message: 'console is forbidden in rocket-core src.',
      },
      {
        selector: "MemberExpression[object.name='process']",
        message: 'process is forbidden in rocket-core src.',
      },
      {
        selector: 'ImportExpression',
        message: 'import() is forbidden in rocket-core src.',
      },
      {
        selector: "CallExpression[callee.name='require']",
        message: 'require() is forbidden in rocket-core src.',
      },
      {
        selector: 'ImportEqualsDeclaration',
        message: 'import = require is forbidden in rocket-core src.',
      },
    ],
  },
};

/** @type {import('eslint').Linter.Config[]} */
const config = [
  {
    ignores: ['dist/**', 'node_modules/**', '**/*.d.ts', '**/*.d.mts'],
  },
  ...baseConfig,
  sourceBoundary,
];

export default config;
