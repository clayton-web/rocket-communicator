import { describe, expect, it } from 'vitest';
import { actionDigest } from '../src/binding.js';
import { validatePrepared, type AdapterPrepared } from '../src/launch.js';

function preparedFrom(body: string, digestOverride?: string): AdapterPrepared {
  const bound = actionDigest({
    method: 'POST',
    url: 'https://10.88.1.1:8443/submit',
    body: Buffer.from(body),
    contentType: 'application/x-www-form-urlencoded',
    cookie: 'sid=s2-secret-cookie-v1',
  });
  return {
    id: 'abcdef0123456789',
    digest: digestOverride ?? bound.digest,
    expiresAt: 1_700_000_000_000,
    cost: '0',
    method: 'POST',
    url: 'https://10.88.1.1:8443/submit',
    bodySha256: bound.bodySha256,
    contentType: 'application/x-www-form-urlencoded',
    cookieSha256: bound.cookieSha256,
  };
}

describe('adapter prepared record', () => {
  it('accepts a prepared record whose digest matches the published hashes', () => {
    expect(() => validatePrepared(preparedFrom('field=one'))).not.toThrow();
  });

  it('rejects a malformed id or digest', () => {
    const prepared = preparedFrom('field=one');
    expect(() => validatePrepared({ ...prepared, id: 'not-hex' })).toThrow(/action id/);
    expect(() => validatePrepared({ ...prepared, digest: 'abc' })).toThrow(/digest/);
  });

  it('rejects a digest that lies about the published hashes', () => {
    const prepared = preparedFrom('field=one', 'a'.repeat(64));
    expect(() => validatePrepared(prepared)).toThrow(/does not match/);
  });
});
