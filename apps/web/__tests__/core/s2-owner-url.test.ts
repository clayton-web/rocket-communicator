// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { CREDENTIAL_URL_CASES } from '../../../../packages/s2-action/src/credential-url-fixtures.js';
import { actionUrlProblem } from '@/lib/core/s2-owner-store';

describe('prepared action URL', () => {
  it('matches the shared credential URL cases', () => {
    for (const item of CREDENTIAL_URL_CASES) {
      const problem = actionUrlProblem(item.url);
      if (item.problem === null) {
        expect(problem, item.url).toBeNull();
      } else if (item.problem === 'userinfo') {
        expect(problem, item.url).toMatch(/userinfo/);
      } else if (item.problem === 'query') {
        expect(problem, item.url).toMatch(/query token/);
      } else {
        expect(problem, item.url).toMatch(/fragment token/);
      }
    }
  });
});
