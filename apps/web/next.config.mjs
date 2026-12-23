import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const monorepoRoot = path.join(__dirname, '../..');

const dbPackageRoot = '../../packages/db';
const domainPackageRoot = '../../packages/domain';
const aiPackageRoot = '../../packages/ai';
const prismaGeneratedClient = `${dbPackageRoot}/dist/generated/client`;
const dbPackageRuntimeTraceFiles = [
  `${dbPackageRoot}/package.json`,
  `${dbPackageRoot}/dist/**/*.js`,
];
const domainPackageRuntimeTraceFiles = [
  `${domainPackageRoot}/package.json`,
  `${domainPackageRoot}/dist/**/*.js`,
];
const aiPackageRuntimeTraceFiles = [
  `${aiPackageRoot}/package.json`,
  `${aiPackageRoot}/dist/**/*.js`,
];
const workspacePackageEntryTraceFiles = [
  '../../apps/web/node_modules/@aicaa/db/package.json',
  '../../apps/web/node_modules/@aicaa/domain/package.json',
  '../../apps/web/node_modules/@aicaa/domain/dist/**/*.js',
];
const workspaceAiPackageEntryTraceFiles = [
  '../../apps/web/node_modules/@aicaa/ai/package.json',
  '../../apps/web/node_modules/@aicaa/ai/dist/**/*.js',
];
const prismaServerlessTraceFiles = [
  `${prismaGeneratedClient}/libquery_engine-rhel-openssl-3.0.x.so.node`,
  `${prismaGeneratedClient}/schema.prisma`,
];
const dbBackedRouteTraceFiles = [
  ...dbPackageRuntimeTraceFiles,
  ...domainPackageRuntimeTraceFiles,
  ...workspacePackageEntryTraceFiles,
  ...prismaServerlessTraceFiles,
];
/**
 * Core routes also load packages/db/dist/index.js (approvals, spend, cancel), which imports
 * @aicaa/rocket-core and @aicaa/s2-action/owner. Without them that import throws
 * ERR_MODULE_NOT_FOUND and the route answers 500. Neither import graph reaches playwright-core.
 */
const rocketCorePackageRoot = '../../packages/rocket-core';
const s2ActionPackageRoot = '../../packages/s2-action';
const dbWorkspaceDependencies = `${dbPackageRoot}/node_modules/@aicaa`;
const coreIndexRouteTraceFiles = [
  ...dbBackedRouteTraceFiles,
  `${rocketCorePackageRoot}/package.json`,
  `${rocketCorePackageRoot}/dist/**/*.js`,
  `${s2ActionPackageRoot}/package.json`,
  `${s2ActionPackageRoot}/dist/**/*.js`,
  `${dbWorkspaceDependencies}/rocket-core/package.json`,
  `${dbWorkspaceDependencies}/rocket-core/dist/**/*.js`,
  `${dbWorkspaceDependencies}/s2-action/package.json`,
  `${dbWorkspaceDependencies}/s2-action/dist/**/*.js`,
  // G1 instruction folders, read at runtime by lib/core/g1/folders.ts.
  './lib/core/g1/instructions/*.md',
];
/** Narrow AI include for the suggestion process route only (A6.3). */
const suggestionProcessRouteTraceFiles = [
  ...dbBackedRouteTraceFiles,
  ...aiPackageRuntimeTraceFiles,
  ...workspaceAiPackageEntryTraceFiles,
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Keep Rocket Core assets off `/_next`, which rocketlogic.ca already uses for the marketing site.
  // Root `/_next` remains available for the current Vercel address.
  assetPrefix: '/core',
  async rewrites() {
    return [
      { source: '/core/_next/:path*', destination: '/_next/:path*' },
      { source: '/core/api/v1/core/:path*', destination: '/api/v1/core/:path*' },
    ];
  },
  transpilePackages: ['@aicaa/domain', '@aicaa/ai'],
  // @aicaa/db and google-auth-library are Node-only; keep them out of client/edge bundles.
  serverExternalPackages: ['@aicaa/db', 'google-auth-library'].concat(
    'playwright-core',
    'sharp',
    '@aicaa/photo-enhance',
  ),
  outputFileTracingRoot: monorepoRoot,
  outputFileTracingIncludes: {
    '/api/v1/core': coreIndexRouteTraceFiles,
    '/api/v1/core/**/*': coreIndexRouteTraceFiles,
    '/api/v1/tasks': dbBackedRouteTraceFiles,
    '/api/v1/tasks/**/*': dbBackedRouteTraceFiles,
    '/api/v1/task-suggestions': dbBackedRouteTraceFiles,
    '/api/v1/task-suggestions/**/*': dbBackedRouteTraceFiles,
    '/api/v1/capabilities/**/*': dbBackedRouteTraceFiles,
    '/api/v1/gmail/**/*': dbBackedRouteTraceFiles,
    '/api/v1/internal/suggestions/process': suggestionProcessRouteTraceFiles,
    '/api/v1/internal/**/*': dbBackedRouteTraceFiles,
    '/c/[token]': dbBackedRouteTraceFiles,
    '/c/**/*': dbBackedRouteTraceFiles,
    '/tasks': dbBackedRouteTraceFiles,
    '/tasks/**/*': dbBackedRouteTraceFiles,
  },
  turbopack: {
    root: monorepoRoot,
    rules: {
      '../../packages/db/dist/**': { type: 'node' },
      '../../packages/db/dist/generated/client/**': { type: 'node' },
    },
  },
};

export default nextConfig;
