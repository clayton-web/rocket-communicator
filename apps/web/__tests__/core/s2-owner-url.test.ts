// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { actionUrlProblem } from '@/lib/core/s2-owner-store';

describe('prepared action URL', () => {
  it('rejects userinfo, fragments, and hyphenated or prefixed token names', () => {
    expect(actionUrlProblem('https://10.88.1.1:8443/submit')).toBeNull();
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?x=1')).toBeNull();
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?zip_code=94107')).toBeNull();
    expect(actionUrlProblem('https://10.88.1.1:8443/submit#section')).toBeNull();
    expect(actionUrlProblem('https://user:secret@10.88.1.1:8443/submit')).toMatch(/userinfo/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?access_token=abc')).toMatch(
      /query token/,
    );
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?Access-Token=abc')).toMatch(
      /query token/,
    );
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?api-key=abc')).toMatch(/query token/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?x-api-key=abc')).toMatch(/query token/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?auth_token=abc')).toMatch(/query token/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?sig=abc')).toMatch(/query token/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?code=abc')).toMatch(/query token/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit#access_token=abc')).toMatch(
      /fragment token/,
    );
    expect(actionUrlProblem('https://10.88.1.1:8443/submit#Access-Token=abc')).toMatch(
      /fragment token/,
    );
    expect(actionUrlProblem('https://10.88.1.1:8443/cb#token')).toMatch(/fragment token/);
  });
});
