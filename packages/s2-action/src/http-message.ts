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

/** Incomplete buffers return null. Bodies larger than 1 MiB are rejected. */
export function tryParseRequest(
  buffer: Buffer,
): ParsedRequest | 'too-large' | 'bad-framing' | null {
  if (buffer.length > 1024 * 1024) return 'too-large';
  const end = buffer.indexOf('\r\n\r\n');
  if (end < 0) return null;
  if (headerFramingBroken(buffer.subarray(0, end))) return 'bad-framing';
  const head = buffer.subarray(0, end).toString('latin1');
  const lines = head.split('\r\n');
  const [method, target] = lines[0]?.split(' ') ?? [];
  if (!method || !target) return null;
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
  const length = Number(headers.get('content-length') ?? '0');
  if (!Number.isInteger(length) || length < 0) return null;
  if (buffer.length < end + 4 + length) return null;
  return { method, target, headers, body: buffer.subarray(end + 4, end + 4 + length) };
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
