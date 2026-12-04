export const internalPackageAllowlist: readonly [];

export const permittedDevDependencies: {
  readonly typescript: '^5.8.2';
  readonly vitest: '^3.0.9';
  readonly eslint: '^9.22.0';
  readonly '@aicaa/eslint-config': 'workspace:*';
  readonly '@aicaa/typescript-config': 'workspace:*';
  readonly '@types/node': '^22.13.10';
};
