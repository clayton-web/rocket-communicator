import { createHash } from 'node:crypto';

export const BINDING_VERSION = 'S2-ACTION-V2';

/** Host the gate will forward. It comes from the approved URL, not a client Host header. */
export function hostFromUrl(url: string): string {
  return new URL(url).host;
}

export function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Digest of the material request. Content-type is the exact header value, trimmed.
 * The cookie input is the Cookie header value actually sent, not a jar snapshot.
 * Body bytes are hashed as-is for every content type.
 */
export function actionDigestFromHashes(input: {
  readonly method: string;
  readonly url: string;
  readonly host: string;
  readonly bodySha256: string;
  readonly contentType: string;
  readonly cookieSha256: string;
}): string {
  return sha256(
    [
      BINDING_VERSION,
      input.method,
      input.url,
      input.host,
      input.bodySha256,
      input.contentType.trim(),
      input.cookieSha256,
    ].join('\n'),
  );
}

export function actionDigest(input: {
  readonly method: string;
  readonly url: string;
  readonly body: Buffer;
  readonly contentType: string;
  readonly cookie: string;
}): { digest: string; bodySha256: string; cookieSha256: string } {
  const bodySha256 = sha256(input.body);
  const cookieSha256 = sha256(input.cookie);
  return {
    digest: actionDigestFromHashes({
      method: input.method,
      url: input.url,
      host: hostFromUrl(input.url),
      bodySha256,
      contentType: input.contentType,
      cookieSha256,
    }),
    bodySha256,
    cookieSha256,
  };
}
