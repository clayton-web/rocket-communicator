import { createHash } from 'node:crypto';

/**
 * The underlying intended operation. Same canonical form as the owner writer
 * in apps/web/lib/core/s2-owner-writer.ts. The payload digest, query, and
 * fragment are not part of the key. Every consequential method shares one
 * class, so a redirect that changes POST to GET does not open a second key.
 */
const METHOD_CLASS = 'consequential';

function canonicalHost(url: URL): string {
  const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
  return url.port.length > 0 ? `${hostname}:${url.port}` : hostname;
}

function canonicalPath(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    path = pathname;
  }
  path = path.replace(/;[^/]*/g, '');
  path = path.replace(/\/+/g, '/');
  path = path.replace(/\s+$/g, '');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  path = path.replace(/\s+$/g, '');
  path = path.toLowerCase();
  if (!path.startsWith('/')) path = `/${path}`;
  return path.length === 0 ? '/' : path;
}

export function intendedOperationKey(method: string, url: string): string {
  void method;
  const parsed = new URL(url);
  return createHash('sha256')
    .update(
      `S2-OPERATION-V2\n${METHOD_CLASS}\n${canonicalHost(parsed)}\n${canonicalPath(parsed.pathname)}`,
      'utf8',
    )
    .digest('hex');
}

export interface IntendedOperation {
  readonly actionKind?: string | null;
  readonly method: string;
  readonly target: string;
  readonly recipient?: string | null;
  readonly thread?: string | null;
}

function label(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Host-derived key. A precomputed digest from the queue is not an input.
 * With no recipient or thread, the key matches the owner writer so an
 * existing uncertain outcome still blocks the operation. Recipient, form,
 * and thread are part of the key when they are present. The payload is not.
 */
export function deriveOperationKey(input: IntendedOperation): string {
  const base = intendedOperationKey(input.method, input.target);
  const kind = label(input.actionKind) || 'consequential';
  const recipient = label(input.recipient);
  const thread = label(input.thread);
  if (kind === 'consequential' && recipient.length === 0 && thread.length === 0) return base;
  const method = input.method.trim().toUpperCase();
  return createHash('sha256')
    .update(`S2-OPERATION-V3\n${kind}\n${method}\n${base}\n${recipient}\n${thread}`, 'utf8')
    .digest('hex');
}
