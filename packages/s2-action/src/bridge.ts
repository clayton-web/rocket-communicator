import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  /** Run whose stop file and ticket directory this request belongs to. */
  readonly runId?: string;
  readonly ticketId?: string;
  readonly ticketDir?: string;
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

/** Apex names and their www hosts. The suffix check still covers every other subdomain. */
export function prohibitedLookupNames(): readonly string[] {
  const names: string[] = [];
  for (const source of PROHIBITED_SOURCES) {
    for (const suffix of source.suffixes) {
      names.push(suffix, `www.${suffix}`);
    }
  }
  return names;
}

/**
 * Resolve prohibited source names once and remember the addresses.
 * A lookup failure does not allow the name: the suffix check still denies it.
 */
export async function loadProhibitedAddresses(
  resolve: (host: string) => Promise<string> = resolveOnce,
  timeoutMs = 2_000,
): Promise<readonly string[]> {
  for (const name of prohibitedLookupNames()) {
    try {
      const address = await withTimeout(resolve(name), timeoutMs);
      if (address) prohibitedIpCache.add(address);
    } catch {
      // The name is still denied. A lookup failure or timeout does not allow the IP.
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
  const preview = {
    method: input.method,
    url: input.url,
    initiator: input.initiator,
    fromServiceWorker: input.fromServiceWorker,
    policy,
  };
  const denied = classifyRequest({ ...preview, approved: false });
  const withBit = classifyRequest({ ...preview, approved: true });
  let approved = false;
  if (input.approved === true && !denied.forwardable && withBit.forwardable) {
    if (!input.stopFile) {
      return { decision: 'refused', reason: 'stop-unwired', effect: 'refused' };
    }
    const ticket = consumeBridgeTicketFile(
      input.ticketDir,
      input.ticketId,
      bridgeBinding({ method: input.method, url: input.url, bytes: input.bytes }),
    );
    if (ticket !== 'ok') {
      return {
        decision: 'refused',
        reason: ticket === 'replay' ? 'replayed-ticket' : 'forged-approval',
        effect: 'refused',
      };
    }
    approved = true;
  }
  const classified = classifyRequest({ ...preview, approved });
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
      approved,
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
    if (sent && approved) {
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
    return sentOutcome(approved, 'no-status', pinned);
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
      return sentOutcome(approved, 'malformed-location', pinned);
    }
    try {
      new URL(location, input.url);
    } catch {
      return sentOutcome(approved, 'malformed-location', pinned);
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

export interface BridgeRun {
  readonly stopFile: string;
  readonly ticketDir?: string;
}

export interface BridgeServerOptions extends Omit<
  BridgeForwardInput,
  'bytes' | 'method' | 'url' | 'runId' | 'ticketId' | 'ticketDir' | 'stopFile' | 'approved'
> {
  readonly stopFile?: string;
  readonly ticketDir?: string;
  /** Uid of the gate process, as SO_PEERCRED reports it to this bridge. */
  readonly gateUid?: number;
  /**
   * Resolver for the prohibited-destination list. Omit it and the bridge uses
   * the system resolver. Pass null in a local fixture so the process does not
   * look up public names.
   */
  readonly prohibitedResolve?: ((host: string) => Promise<string>) | null;
  readonly readPeerUid?: (socket: Socket) => number | null;
  /** Stop latch and tickets for each run. One run's stop does not stop another. */
  readonly runs?: Readonly<Record<string, BridgeRun>>;
}

export interface BridgeServer {
  readonly socketPath: string;
  close: () => Promise<void>;
}

function runBinding(
  options: BridgeServerOptions,
  runId: string,
): { stopFile?: string; ticketDir?: string } | 'missing' {
  if (runId.length === 0) return 'missing';
  const named = options.runs?.[runId];
  if (!named) return { stopFile: undefined, ticketDir: undefined };
  return { stopFile: named.stopFile, ticketDir: named.ticketDir };
}

/** Host-side listener. The gate submits the destination out of band and the exact HTTP bytes after it. */
export async function startBridgeServer(
  socketPath: string,
  options: BridgeServerOptions = {},
): Promise<BridgeServer> {
  if (options.prohibitedResolve !== null) {
    await loadProhibitedAddresses(options.prohibitedResolve ?? resolveOnce);
  }
  const stoppedRuns = new Set<string>();
  const gateUid =
    options.gateUid ?? (typeof process.getuid === 'function' ? process.getuid() : null);
  const readPeer = options.readPeerUid ?? readSocketPeerUid;
  const server = createServer((socket) => {
    void readFrame(socket)
      .then(async (frame) => {
        const peer = readPeer(socket);
        if (gateUid === null || peer === null || peer !== gateUid) {
          writeFrame(socket, { decision: 'refused', reason: 'peer', effect: 'refused' });
          return;
        }
        const runId = frame.runId ?? '';
        const bound = runBinding(options, runId);
        if (bound === 'missing') {
          writeFrame(socket, { decision: 'refused', reason: 'missing-run', effect: 'refused' });
          return;
        }
        if (
          stoppedRuns.has(runId) ||
          (bound.stopFile !== undefined && existsSync(bound.stopFile))
        ) {
          writeFrame(socket, { decision: 'refused', reason: 'stopped', effect: 'stop' });
          return;
        }
        const {
          readPeerUid: _peer,
          runs: _runs,
          gateUid: _uid,
          prohibitedResolve: _names,
          ...forward
        } = options;
        void _peer;
        void _runs;
        void _uid;
        void _names;
        const outcome = await forwardExact({
          ...forward,
          ...frame,
          stopFile: bound.stopFile,
          ticketDir: bound.ticketDir,
          runId,
        });
        if (outcome.decision === 'stop') {
          stoppedRuns.add(runId);
          if (bound.stopFile) noteBridgeStop(bound.stopFile, outcome.reason);
        }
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
    readonly runId?: string;
    readonly ticketId?: string;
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
  runId?: string;
  ticketId?: string;
}): Buffer {
  const method = Buffer.from(input.method);
  const url = Buffer.from(input.url);
  const initiator = Buffer.from(input.initiator);
  const runId = Buffer.from(input.runId ?? '');
  const ticketId = Buffer.from(input.ticketId ?? '');
  const header = Buffer.alloc(
    4 +
      1 +
      1 +
      1 +
      initiator.length +
      2 +
      url.length +
      1 +
      method.length +
      1 +
      runId.length +
      1 +
      ticketId.length +
      4,
  );
  let offset = 0;
  header.write('S2BR', offset, 'latin1');
  offset += 4;
  header.writeUInt8(2, offset);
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
  header.writeUInt8(runId.length, offset);
  offset += 1;
  runId.copy(header, offset);
  offset += runId.length;
  header.writeUInt8(ticketId.length, offset);
  offset += 1;
  ticketId.copy(header, offset);
  offset += ticketId.length;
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
  const version = buffer.readUInt8(4);
  if (version !== 1 && version !== 2) throw new Error('bad bridge frame');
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
  if (buffer.length < offset + methodLength + (version === 2 ? 2 : 0) + 4) return null;
  const method = buffer.subarray(offset, offset + methodLength).toString('utf8');
  offset += methodLength;
  let runId = '';
  let ticketId = '';
  if (version === 2) {
    const runLength = buffer.readUInt8(offset);
    offset += 1;
    if (buffer.length < offset + runLength + 1) return null;
    runId = buffer.subarray(offset, offset + runLength).toString('utf8');
    offset += runLength;
    const ticketLength = buffer.readUInt8(offset);
    offset += 1;
    if (buffer.length < offset + ticketLength + 4) return null;
    ticketId = buffer.subarray(offset, offset + ticketLength).toString('utf8');
    offset += ticketLength;
  }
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
    runId,
    ticketId,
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

const TICKET_ID = /^[0-9a-f]{32}$/;

/** sha256 of the exact method, url, and HTTP bytes. The approved bit is not an input. */
export function bridgeBinding(input: {
  readonly method: string;
  readonly url: string;
  readonly bytes: Buffer;
}): string {
  return createHash('sha256')
    .update(input.method, 'utf8')
    .update('\n')
    .update(input.url, 'utf8')
    .update('\n')
    .update(input.bytes)
    .digest('hex');
}

/** One ticket file for one request. The gate writes it before the frame. */
export function issueBridgeTicketFile(dir: string, binding: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o750 });
  const id = randomBytes(16).toString('hex');
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, binding }), {
    flag: 'wx',
    mode: 0o640,
  });
  return id;
}

export function consumeBridgeTicketFile(
  dir: string | undefined,
  id: string | undefined,
  binding: string,
): 'ok' | 'missing' | 'replay' | 'mismatch' | 'malformed' {
  if (!dir || !id || !TICKET_ID.test(id)) return 'missing';
  const file = path.join(dir, `${id}.json`);
  const used = path.join(dir, `${id}.used`);
  if (existsSync(used)) return 'replay';
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return 'missing';
  }
  let parsed: { id?: unknown; binding?: unknown };
  try {
    parsed = JSON.parse(text) as { id?: unknown; binding?: unknown };
  } catch {
    return 'malformed';
  }
  if (parsed.id !== id || parsed.binding !== binding) return 'mismatch';
  try {
    renameSync(file, used);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && existsSync(used)) return 'replay';
    return 'replay';
  }
  return 'ok';
}

/**
 * SO_PEERCRED of a connected unix socket. A failure refuses the frame.
 * The helper reads a duplicated fd and does not close this process's socket.
 */
export function readSocketPeerUid(socket: Socket): number | null {
  const fd = (socket as unknown as { _handle?: { fd?: number } })._handle?.fd;
  if (typeof fd !== 'number' || fd < 0) return null;
  const script = [
    'import socket, struct',
    'peer = socket.fromfd(3, socket.AF_UNIX, socket.SOCK_STREAM)',
    'cred = peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)',
    'print(struct.unpack("III", cred[:12])[1])',
  ].join('\n');
  const result = spawnSync('python3', ['-c', script], {
    stdio: ['ignore', 'pipe', 'pipe', fd],
    encoding: 'utf8',
    timeout: 2_000,
  });
  if (result.status !== 0) return null;
  const uid = Number(String(result.stdout).trim());
  if (!Number.isInteger(uid) || uid < 0) return null;
  return uid;
}
