/**
 * Shared boundary policy for @aicaa/rocket-core.
 * The internal package allowlist is empty: src may import only relative modules
 * inside this package. Dev tooling is not part of the runtime graph.
 */
export const internalPackageAllowlist = Object.freeze([]);

export const permittedDevDependencies = Object.freeze({
  typescript: '^5.8.2',
  vitest: '^3.0.9',
  eslint: '^9.22.0',
  '@aicaa/eslint-config': 'workspace:*',
  '@aicaa/typescript-config': 'workspace:*',
  '@types/node': '^22.13.10',
});
