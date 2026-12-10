// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { actionUrlProblem } from '@/lib/core/s2-owner-store';

describe('prepared action URL', () => {
  it('rejects userinfo and query tokens', () => {
    expect(actionUrlProblem('https://10.88.1.1:8443/submit')).toBeNull();
    expect(actionUrlProblem('https://user:secret@10.88.1.1:8443/submit')).toMatch(/userinfo/);
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?access_token=abc')).toMatch(
      /query token/,
    );
    expect(actionUrlProblem('https://10.88.1.1:8443/submit?x=1')).toBeNull();
  });
});
