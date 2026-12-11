/** Headers the gate may forward. Everything else is dropped. These are refused outright. */
export const REJECTED_HEADERS = [
  'transfer-encoding',
  'content-encoding',
  'trailer',
  'upgrade',
  'authorization',
  'proxy-authorization',
  'x-http-method-override',
  'x-http-method',
  'x-method-override',
] as const;

export const FORWARDED_HEADERS = ['host', 'content-type', 'content-length', 'cookie'] as const;

export function rejectedHeader(names: Iterable<string>): string | null {
  for (const name of names) {
    if ((REJECTED_HEADERS as readonly string[]).includes(name.toLowerCase()))
      return name.toLowerCase();
  }
  return null;
}

/** Headers the gate keeps. The bridge writes this serialization unchanged. */
export function gateForwardHeaders(
  headers: { get(name: string): string | undefined },
  host: string,
): Array<[string, string]> {
  const kept: Array<[string, string]> = [['host', host]];
  for (const name of FORWARDED_HEADERS) {
    if (name === 'host') continue;
    const value = headers.get(name);
    if (value !== undefined) kept.push([name, value]);
  }
  kept.push(['connection', 'close']);
  return kept;
}
