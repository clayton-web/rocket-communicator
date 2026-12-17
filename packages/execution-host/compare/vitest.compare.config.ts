import base from '../vitest.config';

/** Comparison harness only. Not part of the default test run (no network, no key). */
const config = {
  ...base,
  test: { ...base.test, include: ['compare/**/*.compare.ts'] },
};

export default config;
