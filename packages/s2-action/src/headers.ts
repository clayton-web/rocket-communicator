/** Headers the gate may forward. Everything else is dropped. These are refused outright. */
export const REJECTED_HEADERS = [
  'transfer-encoding',
  'content-encoding',
  'trailer',
  'upgrade',
  'authorization',
  'proxy-authorization',
  'x-http-method-override',
] as const;

export const FORWARDED_HEADERS = ['host', 'content-type', 'content-length', 'cookie'] as const;

export function rejectedHeader(names: Iterable<string>): string | null {
  for (const name of names) {
    if ((REJECTED_HEADERS as readonly string[]).includes(name.toLowerCase()))
      return name.toLowerCase();
  }
  return null;
}
