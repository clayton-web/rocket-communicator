import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { createServer, connect as connectNet, type Socket } from 'node:net';
import {
  classifyRequest,
  methodAfterRedirect,
  redactDiagnostic,
  serviceWorkerRequest,
  type RequestInitiator,
} from './classify-request.js';
import { loadNetworkDeny, normalizeIp, type AddressPolicy } from './destinations.js';
import { requestBytesMatch } from './http-message.js';
import { PROHIBITED_SOURCES } from './prohibited-sources.js';
import {
  inspectResponse,
  responseBody,
  responseHeader,
  responseStatus,
} from './response-policy.js';

const PROXY_KEYS = [
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
];

const SYSTEM_CA_FILES = [
  '/etc/ssl/certs/ca-certificates.crt',
  '/etc/pki/tls/certs/ca-bundle.crt',
  '/etc/ssl/cert.pem',
];

export function systemRootBundle(): Buffer {
  for (const file of SYSTEM_CA_FILES) {
    if (existsSync(file)) return readFileSync(file);
  }
  throw new Error('system trust store is not available');
}

export function proxyConfigured(env: NodeJS.ProcessEnv): boolean {
  return PROXY_KEYS.some((key) => {
    const value = env[key];
    return typeof value === 'string' && value.trim() !== '';
  });
}

export interface BridgeForwardInput {
  /** Exact HTTP/1.1 bytes produced by the gate. Written unchanged. */
  readonly bytes: Buffer;
  readonly method: string;
  readonly url: string;
  readonly approved?: boolean;
  readonly initiator?: RequestInitiator;
  readonly fromServiceWorker?: boolean;
  readonly systemCa?: Buffer;
  readonly resolve?: (host: string) => Promise<string>;
  readonly policy?: AddressPolicy;
  readonly proxyEnv?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  /** When set, a stop is recorded here and later requests in the run are refused. */
  readonly stopFile?: string;
  readonly denyFile?: string;
}

export interface BridgeOutcome {
  readonly decision: 'forwarded' | 'refused' | 'stop' | 'uncertain';
  readonly reason: string;
  readonly effect: string;
  readonly pinnedIp?: string;
  readonly response?: Buffer;
  readonly redirect?: {
    readonly status: number;
    readonly location: string;
    readonly nextMethod: string;
  };
  readonly source?: string;
}

export async function resolveOnce(host: string): Promise<string> {
  const found = await lookup(host, { verbatim: true });
  return found.address;
}

/**
 * Forward one already-classified request. Resolves the name once, pins that
 * address for the TLS connection, and writes `bytes` with no added header or body.
 * Redirects are returned, not followed.
 */
const prohibitedIpCache = new Set<string>();

/** Resolve prohibited source names once and remember the addresses. */
export async function loadProhibitedAddresses(
  resolve: (host: string) => Promise<string> = resolveOnce,
): Promise<readonly string[]> {
  for (const source of PROHIBITED_SOURCES) {
    for (const suffix of source.suffixes) {
      try {
        const address = await resolve(suffix);
        if (address) prohibitedIpCache.add(address);
      } catch {
        // The name is still denied. A lookup failure does not allow the IP.
      }
    }
  }
  return [...prohibitedIpCache];
}

export function clearProhibitedAddresses(): void {
  prohibitedIpCache.clear();
}

export async function forwardExact(input: BridgeForwardInput): Promise<BridgeOutcome> {
  if (input.stopFile && existsSync(input.stopFile)) {
    return { decision: 'refused', reason: 'stopped', effect: 'stop' };
  }
  const env = input.proxyEnv ?? process.env;
  if (proxyConfigured(env)) {
    return { decision: 'refused', reason: 'proxy', effect: 'refused' };
  }
  const policy = mergedPolicy(input);
  const classified = classifyRequest({
    method: input.method,
    url: input.url,
    initiator: input.initiator,
    approved: input.approved,
    fromServiceWorker: input.fromServiceWorker,
    policy,
  });
  if (!classified.forwardable) {
    return {
      decision: 'refused',
      reason: classified.reason,
      effect: classified.effect,
      ...(classified.source ? { source: classified.source } : {}),
    };
  }
  if (!requestBytesMatch(input.bytes, input.method, input.url)) {
    return { decision: 'refused', reason: 'bytes-mismatch', effect: 'refused' };
  }
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return { decision: 'refused', reason: 'ambiguous', effect: 'ambiguous' };
  }
  const literal = normalizeIp(parsed.hostname);
  const port = parsed.port === '' ? 443 : Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { decision: 'refused', reason: 'ambiguous', effect: 'ambiguous' };
  }
  let pinned = literal?.ip ?? '';
  if (!literal) {
    const resolve = input.resolve ?? resolveOnce;
    let address = '';
    try {
      address = await withTimeout(resolve(parsed.hostname), input.timeoutMs ?? 8_000);
    } catch {
      return { decision: 'refused', reason: 'dns-failed', effect: 'refused' };
    }
    const resolved = classifyRequest({
      method: input.method,
      url: input.url,
      initiator: input.initiator,
      approved: input.approved,
      fromServiceWorker: input.fromServiceWorker,
      resolvedIp: address,
      policy,
    });
    if (!resolved.forwardable) {
      return {
        decision: 'refused',
        reason: resolved.reason,
        effect: resolved.effect,
        pinnedIp: address,
        ...(resolved.source ? { source: resolved.source } : {}),
      };
    }
    pinned = address;
  }
  const family = isIP(pinned);
  if (family === 0) return { decision: 'refused', reason: 'dns-failed', effect: 'refused' };
  let response: Buffer;
  try {
    response = await tlsExchange({
      bytes: input.bytes,
      ip: pinned,
      port,
      family,
      servername: literal ? undefined : parsed.hostname,
      ca: input.systemCa ?? systemRootBundle(),
      timeoutMs: input.timeoutMs ?? 8_000,
    });
  } catch (error) {
    const sent = Boolean((error as { sent?: boolean }).sent);
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (sent && input.approved) {
      return {
        decision: 'uncertain',
        reason: 'outcome-uncertain',
        effect: 'uncertain',
        pinnedIp: pinned,
      };
    }
    return {
      decision: 'refused',
      reason: tlsReason(code),
      effect: 'refused',
      pinnedIp: pinned,
    };
  }
  const status = responseStatus(response);
  if (status === 0) {
    return sentOutcome(input.approved, 'no-status', pinned);
  }
  const headerEnd = response.indexOf('\r\n\r\n');
  const disposition = inspectResponse({
    status: responseStatus(response),
    body: responseBody(response),
    headers: headerEnd < 0 ? '' : response.subarray(0, headerEnd).toString('latin1'),
  });
  if (disposition.action === 'stop') {
    recordStop(input.stopFile, disposition.reason);
    return {
      decision: 'stop',
      reason: disposition.reason,
      effect: 'stop',
      pinnedIp: pinned,
      response,
    };
  }
  const location = responseHeader(response, 'location');
  if (status >= 300 && status < 400) {
    if (!location) {
      return sentOutcome(input.approved, 'malformed-location', pinned);
    }
    try {
      new URL(location, input.url);
    } catch {
      return sentOutcome(input.approved, 'malformed-location', pinned);
    }
  }
  const redirect =
    status >= 300 && status < 400 && location
      ? {
          status,
          location: new URL(location, input.url).toString(),
          nextMethod: methodAfterRedirect(status, input.method),
        }
      : undefined;
  return {
    decision: 'forwarded',
    reason: classified.reason,
    effect: classified.effect,
    pinnedIp: pinned,
    response,
    ...(redirect ? { redirect } : {}),
  };
}

export interface BridgeServer {
  readonly socketPath: string;
  close: () => Promise<void>;
}

/** Host-side listener. The gate submits the destination out of band and the exact HTTP bytes after it. */
export function startBridgeServer(
  socketPath: string,
  options: Omit<BridgeForwardInput, 'bytes' | 'method' | 'url'> = {},
): Promise<BridgeServer> {
  let stopped = false;
  const server = createServer((socket) => {
    void readFrame(socket)
      .then(async (frame) => {
        if (stopped || (options.stopFile !== undefined && existsSync(options.stopFile))) {
          writeFrame(socket, { decision: 'refused', reason: 'stopped', effect: 'stop' });
          return;
        }
        const outcome = await forwardExact({ ...options, ...frame });
        if (outcome.decision === 'stop') stopped = true;
        writeFrame(socket, outcome);
      })
      .catch(() => {
        writeFrame(socket, {
          decision: 'refused',
          reason: 'bad-frame',
          effect: 'refused',
        });
      });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      resolve({
        socketPath,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

export function sendToBridge(
  socketPath: string,
  input: {
    readonly bytes: Buffer;
    readonly method: string;
    readonly url: string;
    readonly approved: boolean;
    readonly initiator: RequestInitiator;
    readonly fromServiceWorker: boolean;
  },
): Promise<BridgeOutcome> {
  return new Promise((resolve, reject) => {
    const socket = connectNet(socketPath);
    const chunks: Buffer[] = [];
    socket.on('connect', () => {
      socket.write(encodeRequest(input));
    });
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      try {
        resolve(decodeOutcome(Buffer.concat(chunks)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function bridgeHeaders(headers: { get(name: string): string | undefined }): {
  fromServiceWorker: boolean;
} {
  return { fromServiceWorker: serviceWorkerRequest(headers) };
}

function mergedPolicy(input: BridgeForwardInput): AddressPolicy {
  const file = loadNetworkDeny(input.denyFile);
  return {
    gateways: [...file.gateways, ...(input.policy?.gateways ?? [])],
    macLanCidrs: [...file.macLanCidrs, ...(input.policy?.macLanCidrs ?? [])],
    prohibitedIps: [...prohibitedIpCache, ...(input.policy?.prohibitedIps ?? [])],
  };
}

/** The gate writes this itself. The bridge also writes it and refuses once it exists. */
export function noteBridgeStop(file: string, reason: string): void {
  writeFileSync(file, `${redactDiagnostic(reason)}\n`, { flag: 'a', mode: 0o644 });
}

function recordStop(file: string | undefined, reason: string): void {
  if (!file) return;
  noteBridgeStop(file, reason);
}

function sentOutcome(
  approved: boolean | undefined,
  reason: string,
  pinnedIp: string,
): BridgeOutcome {
  if (approved) {
    return { decision: 'uncertain', reason: 'outcome-uncertain', effect: 'uncertain', pinnedIp };
  }
  return { decision: 'refused', reason, effect: 'refused', pinnedIp };
}

function tlsExchange(input: {
  bytes: Buffer;
  ip: string;
  port: number;
  family: number;
  servername: string | undefined;
  ca: Buffer;
  timeoutMs: number;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = connectTls({
      host: input.ip,
      port: input.port,
      servername: input.servername,
      ca: input.ca,
      rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => {
        callback(null, input.ip, input.family);
      },
    });
    const chunks: Buffer[] = [];
    let sent = false;
    const timer = setTimeout(() => {
      socket.destroy();
      finish(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    }, input.timeoutMs);
    let settled = false;
    const finish = (error?: Error, body?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(Object.assign(error, { sent }));
      else resolve(body ?? Buffer.concat(chunks));
    };
    socket.once('secureConnect', () => {
      sent = true;
      socket.write(input.bytes, (error) => {
        if (error) finish(error);
      });
    });
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => finish());
    socket.on('error', (error) => finish(error));
  });
}

function tlsReason(code: string): string {
  if (code === 'CERT_HAS_EXPIRED') return 'tls-expired';
  if (
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'
  ) {
    return 'tls-untrusted';
  }
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return 'tls-hostname';
  return 'tls-rejected';
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dns-timeout')), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function encodeRequest(input: {
  bytes: Buffer;
  method: string;
  url: string;
  approved: boolean;
  initiator: string;
  fromServiceWorker: boolean;
}): Buffer {
  const method = Buffer.from(input.method);
  const url = Buffer.from(input.url);
  const initiator = Buffer.from(input.initiator);
  const header = Buffer.alloc(
    4 + 1 + 1 + 1 + initiator.length + 2 + url.length + 1 + method.length + 4,
  );
  let offset = 0;
  header.write('S2BR', offset, 'latin1');
  offset += 4;
  header.writeUInt8(1, offset);
  offset += 1;
  header.writeUInt8((input.approved ? 1 : 0) | (input.fromServiceWorker ? 2 : 0), offset);
  offset += 1;
  header.writeUInt8(initiator.length, offset);
  offset += 1;
  initiator.copy(header, offset);
  offset += initiator.length;
  header.writeUInt16BE(url.length, offset);
  offset += 2;
  url.copy(header, offset);
  offset += url.length;
  header.writeUInt8(method.length, offset);
  offset += 1;
  method.copy(header, offset);
  offset += method.length;
  header.writeUInt32BE(input.bytes.length, offset);
  return Buffer.concat([header, input.bytes]);
}

function writeFrame(socket: Socket, outcome: BridgeOutcome): void {
  const decision = Buffer.from(outcome.decision);
  const reason = Buffer.from(outcome.reason);
  const body = outcome.response ?? Buffer.alloc(0);
  const header = Buffer.alloc(4 + 1 + 1 + decision.length + 2 + reason.length + 4);
  let offset = 0;
  header.write('S2BA', offset, 'latin1');
  offset += 4;
  header.writeUInt8(1, offset);
  offset += 1;
  header.writeUInt8(decision.length, offset);
  offset += 1;
  decision.copy(header, offset);
  offset += decision.length;
  header.writeUInt16BE(reason.length, offset);
  offset += 2;
  reason.copy(header, offset);
  offset += reason.length;
  header.writeUInt32BE(body.length, offset);
  socket.end(Buffer.concat([header, body]));
}

function readFrame(socket: Socket): Promise<BridgeForwardInput> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const ok = (frame: BridgeForwardInput) => {
      if (settled) return;
      settled = true;
      resolve(frame);
    };
    socket.on('data', (chunk) => {
      try {
        chunks.push(chunk);
        const decoded = tryDecodeRequest(Buffer.concat(chunks));
        if (decoded) ok(decoded);
      } catch (error) {
        fail(error instanceof Error ? error : new Error('bad bridge frame'));
      }
    });
    socket.on('error', fail);
    socket.on('end', () => fail(new Error('bridge frame closed')));
  });
}

const MAX_HTTP_BYTES = 1024 * 1024;

function tryDecodeRequest(buffer: Buffer): BridgeForwardInput | null {
  if (buffer.length > MAX_HTTP_BYTES + 4096) throw new Error('frame-too-large');
  if (buffer.length < 8) return null;
  if (buffer.subarray(0, 4).toString('latin1') !== 'S2BR') throw new Error('bad bridge frame');
  let offset = 5;
  const flags = buffer.readUInt8(offset);
  offset += 1;
  const initiatorLength = buffer.readUInt8(offset);
  offset += 1;
  if (buffer.length < offset + initiatorLength + 2) return null;
  const initiator = buffer.subarray(offset, offset + initiatorLength).toString('utf8');
  offset += initiatorLength;
  const urlLength = buffer.readUInt16BE(offset);
  offset += 2;
  if (buffer.length < offset + urlLength + 1) return null;
  const url = buffer.subarray(offset, offset + urlLength).toString('utf8');
  offset += urlLength;
  const methodLength = buffer.readUInt8(offset);
  offset += 1;
  if (buffer.length < offset + methodLength + 4) return null;
  const method = buffer.subarray(offset, offset + methodLength).toString('utf8');
  offset += methodLength;
  const size = buffer.readUInt32BE(offset);
  offset += 4;
  if (size > MAX_HTTP_BYTES) throw new Error('frame-too-large');
  if (buffer.length < offset + size) return null;
  return {
    bytes: buffer.subarray(offset, offset + size),
    method,
    url,
    approved: (flags & 1) === 1,
    fromServiceWorker: (flags & 2) === 2,
    initiator: initiator as RequestInitiator,
  };
}

function decodeOutcome(buffer: Buffer): BridgeOutcome {
  if (buffer.subarray(0, 4).toString('latin1') !== 'S2BA') throw new Error('bad bridge answer');
  let offset = 5;
  const decisionLength = buffer.readUInt8(offset);
  offset += 1;
  const decision = buffer.subarray(offset, offset + decisionLength).toString('utf8');
  offset += decisionLength;
  const reasonLength = buffer.readUInt16BE(offset);
  offset += 2;
  const reason = buffer.subarray(offset, offset + reasonLength).toString('utf8');
  offset += reasonLength;
  const size = buffer.readUInt32BE(offset);
  offset += 4;
  const response = buffer.subarray(offset, offset + size);
  if (
    decision !== 'forwarded' &&
    decision !== 'refused' &&
    decision !== 'stop' &&
    decision !== 'uncertain'
  ) {
    throw new Error('bad bridge decision');
  }
  return { decision, reason, effect: reason, ...(size > 0 ? { response } : {}) };
}
