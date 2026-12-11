/** Origin-form only. A bare word, asterisk, or absolute URL is not a path on this gate. */
export function isOriginFormTarget(target: string): boolean {
  return target.startsWith('/') && !target.startsWith('//');
}

export interface ParsedRequest {
  method: string;
  target: string;
  headers: Map<string, string>;
  body: Buffer;
}

function headerFramingBroken(head: Buffer): boolean {
  for (let index = 0; index < head.length; index += 1) {
    const byte = head[index] ?? 0;
    if (byte === 0x0d) {
      if (head[index + 1] !== 0x0a) return true;
      index += 1;
      continue;
    }
    if (byte === 0x09) continue;
    if (byte < 0x20 || byte === 0x7f) return true;
  }
  return false;
}

const MAX_BODY = 1024 * 1024;

/**
 * Content-Length is a decimal byte count. `1e308` is not a length: Number()
 * turns it into a value past the safe integer range and the parser would wait forever.
 */
export function decimalContentLength(raw: string): number | null {
  const text = raw.trim();
  if (!/^[0-9]+$/.test(text) || text.length > 8) return null;
  const length = Number(text);
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_BODY) return null;
  return length;
}

const BYTE_REJECTED = new Set([
  'x-http-method-override',
  'x-http-method',
  'x-method-override',
  'upgrade',
  'transfer-encoding',
  'authorization',
  'proxy-authorization',
]);

/** Raw header lines, before a map can collapse duplicates. */
export function headerByteProblem(
  lines: readonly string[],
): 'rejected-header' | 'content-length' | null {
  let lengths = 0;
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name === '' || BYTE_REJECTED.has(name)) return 'rejected-header';
    if (name !== 'content-length') continue;
    lengths += 1;
    if (lengths > 1) return 'content-length';
    if (decimalContentLength(line.slice(colon + 1)) === null) return 'content-length';
  }
  return null;
}

/** Incomplete buffers return null. Bodies larger than 1 MiB are rejected. */
export function tryParseRequest(
  buffer: Buffer,
): ParsedRequest | 'too-large' | 'bad-framing' | null {
  if (buffer.length > MAX_BODY) return 'too-large';
  const end = buffer.indexOf('\r\n\r\n');
  if (end < 0) return null;
  if (headerFramingBroken(buffer.subarray(0, end))) return 'bad-framing';
  const head = buffer.subarray(0, end).toString('latin1');
  const lines = head.split('\r\n');
  const [method, target] = lines[0]?.split(' ') ?? [];
  if (!method || !target) return null;
  if (headerByteProblem(lines.slice(1))) return 'bad-framing';
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (name === 'cookie' && headers.has('cookie')) {
      headers.set('cookie', `${headers.get('cookie')}; ${value}`);
    } else {
      headers.set(name, value);
    }
  }
  const length = decimalContentLength(headers.get('content-length') ?? '0');
  if (length === null) return 'bad-framing';
  if (buffer.length < end + 4 + length) return null;
  return { method, target, headers, body: buffer.subarray(end + 4, end + 4 + length) };
}

/**
 * One complete request and any bytes that followed it. Null means the buffer
 * does not yet contain a whole request. A later request on the same connection
 * stays in `rest` so the gate can answer it instead of discarding it.
 */
export function splitHttpRequest(buffer: Buffer): {
  request: ParsedRequest | 'too-large' | 'bad-framing';
  rest: Buffer;
} | null {
  if (buffer.length > MAX_BODY && buffer.indexOf('\r\n\r\n') < 0) {
    return { request: 'too-large', rest: Buffer.alloc(0) };
  }
  const parsed = tryParseRequest(buffer);
  if (parsed === null) return null;
  if (parsed === 'too-large' || parsed === 'bad-framing') {
    return { request: parsed, rest: Buffer.alloc(0) };
  }
  const end = buffer.indexOf('\r\n\r\n');
  const length = decimalContentLength(parsed.headers.get('content-length') ?? '0');
  if (length === null || end < 0) return { request: 'bad-framing', rest: Buffer.alloc(0) };
  return { request: parsed, rest: Buffer.from(buffer.subarray(end + 4 + length)) };
}

export function serializeRequest(input: {
  method: string;
  target: string;
  headers: ReadonlyArray<readonly [string, string]>;
  body: Buffer;
}): Buffer {
  const lines = [`${input.method} ${input.target} HTTP/1.1`];
  for (const [name, value] of input.headers) lines.push(`${name}: ${value}`);
  const head = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
  return Buffer.concat([head, input.body]);
}

/**
 * The bytes on the wire must be the request that was classified.
 * Host may omit the port. A present port, the path, the method, and
 * Content-Length must match.
 */
export function requestBytesMatch(bytes: Buffer, method: string, url: string): boolean {
  const end = bytes.indexOf('\r\n\r\n');
  if (end < 0) return false;
  const head = bytes.subarray(0, end).toString('latin1');
  const lines = head.split('\r\n');
  const [wireMethod, target, version] = lines[0]?.split(' ') ?? [];
  if (!wireMethod || !target || version !== 'HTTP/1.1') return false;
  if (wireMethod.toUpperCase() !== method.toUpperCase()) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (target !== `${parsed.pathname}${parsed.search}`) return false;
  const headerLines = lines.slice(1);
  const hostLines = headerLines.filter((line) => line.toLowerCase().startsWith('host:'));
  if (hostLines.length !== 1) return false;
  if (headerByteProblem(headerLines)) return false;
  const hostLine = hostLines[0];
  if (!hostLine) return false;
  const hostValue = hostLine
    .slice(hostLine.indexOf(':') + 1)
    .trim()
    .toLowerCase();
  const expectedHost = parsed.host.toLowerCase();
  const expectedName = parsed.hostname.toLowerCase();
  if (hostValue !== expectedHost && hostValue !== expectedName) return false;
  if (hostValue.includes(':') && hostValue !== expectedHost) return false;
  const lengthLine = lines
    .slice(1)
    .find((line) => line.toLowerCase().startsWith('content-length:'));
  const body = bytes.subarray(end + 4);
  if (!lengthLine) return body.length === 0;
  const length = decimalContentLength(lengthLine.slice(lengthLine.indexOf(':') + 1));
  return length !== null && length === body.length;
}

export function statusLine(buffer: Buffer): string {
  const end = buffer.indexOf('\r\n');
  if (end < 0) return buffer.toString('latin1');
  return buffer.subarray(0, end).toString('latin1');
}

export function headerValue(buffer: Buffer, name: string): string | null {
  const end = buffer.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const head = buffer.subarray(0, end).toString('latin1');
  const prefix = `${name.toLowerCase()}:`;
  for (const line of head.split('\r\n')) {
    if (line.toLowerCase().startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return null;
}
