import { connect as connectNet } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { GATE_HOST, GATE_PORT } from './ids.js';

export type BrowserEgress = 'gate' | 'bridge' | 'block';

/** External https goes to the gate, which is the only host the browser may dial. */
export function browserEgressPlan(url: string, gateHost = GATE_HOST): BrowserEgress {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'block';
  }
  if (parsed.hostname === gateHost) return 'gate';
  if (parsed.protocol !== 'https:') return 'block';
  return 'bridge';
}

export interface LiveRouteInput {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export type LiveRouteDecision =
  | { readonly action: 'gate' }
  | { readonly action: 'block' }
  | { readonly action: 'bridge'; readonly bytes: Buffer };

/**
 * The Chromium route handler's decision. A live URL becomes an absolute-form
 * request for the gate. It is not a TCP connection to the destination.
 */
export function handleBrowserRoute(input: LiveRouteInput, gateHost = GATE_HOST): LiveRouteDecision {
  const plan = browserEgressPlan(input.url, gateHost);
  if (plan === 'gate') return { action: 'gate' };
  if (plan !== 'bridge') return { action: 'block' };
  return { action: 'bridge', bytes: absoluteFormRequest(input) };
}

function absoluteFormRequest(input: LiveRouteInput): Buffer {
  const parsed = new URL(input.url);
  const lines = [`${input.method.toUpperCase()} ${input.url} HTTP/1.1`, `host: ${parsed.host}`];
  const contentType = headerOf(input.headers, 'content-type');
  if (contentType) lines.push(`content-type: ${contentType}`);
  const cookie = headerOf(input.headers, 'cookie');
  if (cookie) lines.push(`cookie: ${cookie}`);
  if (input.body.length > 0) lines.push(`content-length: ${input.body.length}`);
  const head = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
  return Buffer.concat([head, input.body]);
}

function headerOf(headers: Readonly<Record<string, string>>, name: string): string | undefined {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return found?.[1];
}

export interface GateDial {
  readonly host: string;
  readonly port: number;
  /** Only this host may be dialed. The destination name is not a dial target. */
  readonly allowedHost?: string;
  readonly ca?: Buffer;
  readonly servername?: string;
}

/**
 * Write the gate request. Any host other than the gate is a direct-egress attempt
 * and is refused before a socket is opened.
 */
export function deliverToGate(bytes: Buffer, dial: GateDial, timeoutMs = 1_500): Promise<Buffer> {
  const allowed = dial.allowedHost ?? GATE_HOST;
  if (dial.host !== allowed) return Promise.reject(new Error('direct-egress'));
  return new Promise((resolve, reject) => {
    const socket = dial.ca
      ? connectTls({
          host: dial.host,
          port: dial.port,
          ca: dial.ca,
          servername: dial.servername ?? 'fixture',
          rejectUnauthorized: true,
        })
      : connectNet({ host: dial.host, port: dial.port });
    const chunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      socket.destroy();
      finish(new Error('gate-timeout'));
    }, timeoutMs);
    const finish = (error?: Error, body?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(body ?? Buffer.concat(chunks));
    };
    const send = () => socket.end(bytes);
    if (dial.ca) socket.once('secureConnect', send);
    else socket.once('connect', send);
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('error', (error) => finish(error));
    socket.on('end', () => finish());
  });
}

export const LIVE_GATE_DIAL = { host: GATE_HOST, port: GATE_PORT } as const;
