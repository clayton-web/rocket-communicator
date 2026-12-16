import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Activation guard (Dec 15, 2026). The merge of PR #77 started a production-target
 * Git build on main. Production must move only through the inspected path in
 * docs/DEPLOYMENT.md (deploy --prod --skip-domain, inspect, promote), so Git pushes
 * to main create no deployment at all. The same file sits at the repository root and
 * in apps/web because the project's Root Directory setting is not readable from here,
 * and Vercel reads vercel.json from the Root Directory only.
 */
const repoRoot = path.resolve(__dirname, '../../..');

describe('production deploy guard', () => {
  for (const file of ['vercel.json', 'apps/web/vercel.json']) {
    it(`${file} disables Git deployments of main`, () => {
      const config = JSON.parse(readFileSync(path.join(repoRoot, file), 'utf8')) as {
        git?: { deploymentEnabled?: unknown };
      };
      expect(config.git?.deploymentEnabled).toEqual({ main: false });
    });
  }
});
