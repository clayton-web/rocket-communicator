import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PROTECTED_ACCEPTANCE_FILES,
  checkProtectedFiles,
  selfTest,
} from '../check-protected-acceptance.mjs';

test('the protected list starts empty and the empty check passes', () => {
  assert.deepEqual(PROTECTED_ACCEPTANCE_FILES, []);
  assert.deepEqual(checkProtectedFiles(process.cwd(), PROTECTED_ACCEPTANCE_FILES), []);
});

test('the negative fixture fails only after it is modified', () => {
  assert.equal(selfTest(), 0);
});
