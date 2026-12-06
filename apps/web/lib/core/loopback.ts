export const CORE_VERIFICATION_SELECTOR = '[data-core-verification]';

export function assertLoopbackHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LoopbackUrlError('invalid_url');
  }
  if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') {
    throw new LoopbackUrlError('external_target');
  }
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    throw new LoopbackUrlError('external_target');
  }
  return url;
}

export class LoopbackUrlError extends Error {
  readonly code: 'invalid_url' | 'external_target';

  constructor(code: 'invalid_url' | 'external_target') {
    super(code);
    this.name = 'LoopbackUrlError';
    this.code = code;
  }
}
