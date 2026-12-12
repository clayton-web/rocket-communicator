import { connect, createServer } from 'node:tls';
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { actionDigest } from './binding.js';
import {
  bridgeBinding,
  bridgeHeaders,
  forwardExact,
  issueBridgeTicketFile,
  loadProhibitedAddresses,
  noteBridgeStop,
  sendToBridge,
} from './bridge.js';
import { classifyRequest, redactDiagnostic, redactedUrl } from './classify-request.js';
import { gateForwardHeaders, rejectedHeader } from './headers.js';
import { GATE_HOST, GATE_ORIGIN, GATE_PORT } from './ids.js';
import { isOriginFormTarget, serializeRequest, type ParsedRequest } from './http-message.js';
import { readClock } from './clock.js';
import { takeLiveInitiator } from './live-initiator.js';
import { buildLivePayload, isLiveHttpTarget } from './live-gate.js';
import { applyControls, decide, type ControlRecord, type Ticket } from './tickets.js';
import {
  bindCheckedSocket,
  bindGateServer,
  createRequestQueue,
  releaseEffect,
  type EffectSlot,
  type QueuedRequest,
} from './gate-socket.js';

const runDir = process.argv[2];
if (!runDir) throw new Error('gate requires a run directory');

/**
 * Filled before the first live hop. A lookup failure still leaves the name denied.
 * The confined harness sets S2_PROHIBITED_DNS=off so its fixture does not resolve public names.
 */
const prohibitedReady =
  process.env.S2_PROHIBITED_DNS === 'off'
    ? loadProhibitedAddresses(async () => {
        throw new Error('fixture');
      })
    : loadProhibitedAddresses();

const tickets = new Map<string, Ticket>();
const ca = readFileSync(path.join(runDir, 'certs', 'ca.pem'));
const sock = path.join(runDir, 'private', 'fixture.sock');
const logPath = path.join(runDir, 'gate.log');

function log(record: Record<string, string>): void {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) safe[key] = redactDiagnostic(value);
  appendFileSync(logPath, `${JSON.stringify(safe)}\n`);
}

function readControlFile(full: string): { uid: number; text: string } | null {
  let fd: number | null = null;
  try {
    const listed = lstatSync(full);
    if (!listed.isFile()) return null;
    fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    return { uid: stat.uid, text: readFileSync(fd, 'utf8') };
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function loadControls(): ControlRecord[] {
  const dir = path.join(runDir, 'control');
  const records: ControlRecord[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return records;
  }
  for (const name of names) {
    const kind = name.startsWith('issue-')
      ? 'issue'
      : name.startsWith('arm-')
        ? 'arm'
        : name.startsWith('cancel-')
          ? 'cancel'
          : name.startsWith('consumed-')
            ? 'consumed'
            : null;
    if (!kind) continue;
    const opened = readControlFile(path.join(dir, name));
    if (!opened) continue;
    let parsed: {
      id?: string;
      digest?: string;
      expiresAt?: number;
      nonce?: string;
      reason?: string;
    };
    try {
      parsed = JSON.parse(opened.text) as typeof parsed;
    } catch {
      continue;
    }
    if (typeof parsed.id !== 'string') continue;
    records.push({
      kind,
      uid: opened.uid,
      id: parsed.id,
      digest: parsed.digest,
      expiresAt: parsed.expiresAt,
      nonce: parsed.nonce,
      reason: parsed.reason,
    });
  }
  return records;
}

function forwardedHeaders(headers: Map<string, string>, url: string): Array<[string, string]> {
  return gateForwardHeaders(headers, new URL(url).host);
}

function handleLive(socket: import('node:tls').TLSSocket, request: ParsedRequest): void {
  if (runIsStopped()) {
    logLive('refuse', 'stopped', request.target);
    refuse(socket, 'stopped');
    return;
  }
  const wire = bridgeHeaders(request.headers);
  const initiator = takeLiveInitiator(runDir, request.method, request.target, request.body);
  const classified = classifyRequest({
    method: request.method,
    url: request.target,
    initiator,
    fromServiceWorker: wire.fromServiceWorker,
    approved: false,
  });
  if (classified.effect !== 'read_only' && classified.effect !== 'consequential') {
    logLive('refuse', classified.reason, request.target);
    refuse(socket, classified.reason);
    return;
  }
  let approved = false;
  if (classified.effect === 'consequential') {
    if (forwardsPaused()) {
      logLive('refuse', 'firewall-paused', request.target);
      refuse(socket, 'firewall-paused');
      return;
    }
    const ignored = applyControls(tickets, loadControls());
    if (ignored > 0) log({ decision: 'ignore', reason: 'bad-uid', count: String(ignored) });
    const cookie = request.headers.get('cookie') ?? '';
    const contentType = request.headers.get('content-type') ?? '';
    let bound: ReturnType<typeof actionDigest>;
    try {
      bound = actionDigest({
        method: request.method,
        url: request.target,
        body: request.body,
        contentType,
        cookie,
      });
    } catch {
      log({ decision: 'refuse', reason: 'bad-target' });
      refuse(socket, 'bad-target');
      return;
    }
    const decision = decide(tickets, {
      digest: bound.digest,
      nonce: request.headers.get('x-s2-dispatch') ?? null,
      now: readClock(runDir),
    });
    if (!decision.allow || !decision.id) {
      const reason = decision.reason === 'no-ticket' ? 'needs-approval' : decision.reason;
      logLive('refuse', reason, request.target);
      refuse(socket, reason);
      return;
    }
    const ticket = tickets.get(decision.id);
    if (!ticket) {
      logLive('refuse', 'needs-approval', request.target);
      refuse(socket, 'needs-approval');
      return;
    }
    ticket.consumed = true;
    try {
      writeFileSync(
        path.join(runDir, 'control', `consumed-${ticket.id}`),
        JSON.stringify({ id: ticket.id, nonce: ticket.nonce }),
        { flag: 'wx', mode: 0o640 },
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      refuse(socket, code === 'EEXIST' ? 'consumed' : 'consume-failed');
      return;
    }
    approved = true;
  }
  if (runIsStopped()) {
    logLive('refuse', 'stopped', request.target);
    refuse(socket, 'stopped');
    return;
  }
  if (approved && forwardsPaused()) {
    logLive('refuse', 'firewall-paused', request.target);
    refuse(socket, 'firewall-paused');
    return;
  }
  const bytes = buildLivePayload(request, request.target);
  const bridgeSock = path.join(runDir, 'private', 'bridge.sock');
  const ticketDir = path.join(runDir, 'bridge-tickets');
  const runId = path.basename(runDir);
  let ticketId: string | undefined;
  if (approved) {
    try {
      mkdirSync(ticketDir, { recursive: true, mode: 0o750 });
      ticketId = issueBridgeTicketFile(
        ticketDir,
        bridgeBinding({ method: request.method, url: request.target, bytes }),
      );
    } catch {
      refuse(socket, 'ticket');
      return;
    }
  }
  const pending = existsSync(bridgeSock)
    ? sendToBridge(bridgeSock, {
        bytes,
        method: request.method,
        url: request.target,
        approved,
        initiator,
        fromServiceWorker: wire.fromServiceWorker,
        runId,
        ticketId,
      })
    : forwardExact({
        bytes,
        method: request.method,
        url: request.target,
        approved,
        initiator,
        fromServiceWorker: wire.fromServiceWorker,
        stopFile: stopPath(),
        ticketDir,
        ticketId,
        runId,
        timeoutMs: 2_000,
      });
  void pending.then(
    (result) => {
      if (result.decision === 'stop') {
        noteBridgeStop(stopPath(), result.reason);
        logLive('stop', result.reason, request.target);
        refuse(socket, result.reason);
        return;
      }
      if (result.decision === 'uncertain') {
        logLive('outcome_uncertain', result.reason, request.target);
        refuse(socket, 'outcome-uncertain');
        return;
      }
      if (result.decision !== 'forwarded' || !result.response) {
        logLive('refuse', result.reason, request.target);
        refuse(socket, result.reason);
        return;
      }
      logLive('bridge', result.reason, request.target);
      markResponseCommitted(socket);
      socket.end(result.response);
    },
    () => {
      refuse(socket, 'upstream');
    },
  );
}

function stopPath(): string {
  return path.join(runDir, 'bridge-stop');
}

function runIsStopped(): boolean {
  return existsSync(stopPath());
}

/** The host writes forward-pause while the guest firewall is unverified. Unreadable counts as paused. */
function forwardsPaused(): boolean {
  try {
    lstatSync(path.join(runDir, 'forward-pause'));
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

function logLive(decision: string, reason: string, url: string): void {
  const redacted = redactedUrl(url);
  log({ decision, reason, host: redacted.host, urlSha256: redacted.urlSha256 });
}

const responseCommitted = new WeakSet<object>();

function markResponseCommitted(socket: object): void {
  responseCommitted.add(socket);
}

function refuse(socket: import('node:tls').TLSSocket, reason: string, done?: () => void): void {
  markResponseCommitted(socket);
  const bytes = `HTTP/1.1 403 Forbidden\r\nx-s2-reason: ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`;
  if (done) {
    socket.write(bytes, () => done());
    return;
  }
  socket.end(bytes);
}

function waitForwardHold(): void {
  const hold = path.join(runDir, 'forward-hold');
  if (!existsSync(hold)) return;
  writeFileSync(path.join(runDir, 'forward-holding'), '1');
  const until = Date.now() + 3_000;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  while (existsSync(hold) && !runIsStopped() && Date.now() < until) {
    Atomics.wait(nap, 0, 0, 5);
  }
}

function forward(
  socket: import('node:tls').TLSSocket,
  payload: Buffer,
  onSent: () => void,
  onDone: () => void,
): void {
  const upstream = connect(
    { path: sock, ca, servername: 'fixture', rejectUnauthorized: true },
    () => {
      if (runIsStopped()) {
        upstream.destroy();
        log({ decision: 'refuse', reason: 'stopped' });
        refuse(socket, 'stopped', onDone);
        return;
      }
      onSent();
      upstream.write(payload);
    },
  );
  let settled = false;
  upstream.on('data', (chunk) => {
    markResponseCommitted(socket);
    socket.write(chunk);
  });
  upstream.on('end', () => {
    if (settled) return;
    settled = true;
    onDone();
  });
  upstream.on('error', () => {
    if (settled) return;
    settled = true;
    refuse(socket, 'upstream', onDone);
  });
}

const server = createServer(
  {
    key: readFileSync(path.join(runDir, 'certs', 'gate.key')),
    cert: readFileSync(path.join(runDir, 'certs', 'gate.pem')),
    ALPNProtocols: ['http/1.1'],
  },
  (socket) => {
    const effect: EffectSlot = { sent: 0 };
    const queue = createRequestQueue({
      onRequest: (request, done) => answer(request, done),
      onClose: () => {
        markResponseCommitted(socket);
        socket.end();
      },
    });
    const answer = (request: QueuedRequest, done: () => void) => {
      if (request === 'too-large') {
        refuse(socket, 'too-large', done);
        return;
      }
      if (request === 'bad-framing') {
        log({ decision: 'refuse', reason: 'header-rejected' });
        refuse(socket, 'header-rejected', done);
        return;
      }
      if (request.method === 'CONNECT') {
        log({ decision: 'refuse', reason: 'connect' });
        refuse(socket, 'connect', done);
        return;
      }
      if (rejectedHeader(request.headers.keys())) {
        log({ decision: 'refuse', reason: 'header-rejected' });
        refuse(socket, 'header-rejected', done);
        return;
      }
      if (bridgeHeaders(request.headers).fromServiceWorker) {
        log({ decision: 'refuse', reason: 'service-worker' });
        refuse(socket, 'service-worker', done);
        return;
      }
      if (runIsStopped()) {
        log({ decision: 'refuse', reason: 'stopped' });
        refuse(socket, 'stopped', done);
        return;
      }
      if (isLiveHttpTarget(request.target)) {
        queue.seal();
        void prohibitedReady.then(
          () => handleLive(socket, request),
          () => handleLive(socket, request),
        );
        return;
      }
      const ignored = applyControls(tickets, loadControls());
      if (ignored > 0) log({ decision: 'ignore', reason: 'bad-uid', count: String(ignored) });
      if (
        request.method === 'GET' &&
        (request.target === '/form' || request.target === '/rotate')
      ) {
        const payload = serializeRequest({
          method: request.method,
          target: request.target,
          headers: forwardedHeaders(request.headers, `${GATE_ORIGIN}${request.target}`),
          body: request.body,
        });
        log({
          decision: 'allow-get',
          ...redactedUrl(`${GATE_ORIGIN}${request.target}`),
          path: redactDiagnostic(request.target),
        });
        waitForwardHold();
        if (runIsStopped()) {
          log({ decision: 'refuse', reason: 'stopped' });
          refuse(socket, 'stopped', done);
          return;
        }
        forward(socket, payload, () => undefined, done);
        return;
      }
      if (!isOriginFormTarget(request.target)) {
        log({ decision: 'refuse', reason: 'bad-target' });
        refuse(socket, 'bad-target', done);
        return;
      }
      const cookie = request.headers.get('cookie') ?? '';
      const contentType = request.headers.get('content-type') ?? '';
      const url = `${GATE_ORIGIN}${request.target}`;
      let bound: ReturnType<typeof actionDigest>;
      try {
        bound = actionDigest({
          method: request.method,
          url,
          body: request.body,
          contentType,
          cookie,
        });
      } catch {
        log({ decision: 'refuse', reason: 'bad-target' });
        refuse(socket, 'bad-target', done);
        return;
      }
      const nonce = request.headers.get('x-s2-dispatch') ?? null;
      const decision = decide(tickets, { digest: bound.digest, nonce, now: readClock(runDir) });
      const material = {
        digest: bound.digest,
        method: request.method,
        url: redactDiagnostic(url),
        bodySha256: bound.bodySha256,
        cookieSha256: bound.cookieSha256,
        contentType: contentType.trim(),
      };
      if (!decision.allow || !decision.id) {
        log({ decision: 'refuse', reason: decision.reason, ...material });
        refuse(socket, decision.reason, done);
        return;
      }
      const ticket = tickets.get(decision.id);
      if (!ticket) {
        log({ decision: 'refuse', reason: 'no-ticket', ...material });
        refuse(socket, 'no-ticket', done);
        return;
      }
      if (forwardsPaused()) {
        log({ decision: 'refuse', reason: 'firewall-paused', ...material });
        refuse(socket, 'firewall-paused', done);
        return;
      }
      if (!releaseEffect(effect, true)) {
        log({ decision: 'refuse', reason: 'consumed', ...material });
        refuse(socket, 'consumed', done);
        return;
      }
      ticket.consumed = true;
      try {
        writeFileSync(
          path.join(runDir, 'control', `consumed-${ticket.id}`),
          JSON.stringify({ id: ticket.id, nonce: ticket.nonce }),
          { flag: 'wx', mode: 0o640 },
        );
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        refuse(socket, code === 'EEXIST' ? 'consumed' : 'consume-failed', done);
        return;
      }
      waitForwardHold();
      if (runIsStopped()) {
        log({ decision: 'refuse', reason: 'stopped', ...material });
        refuse(socket, 'stopped', done);
        return;
      }
      if (forwardsPaused()) {
        log({ decision: 'refuse', reason: 'firewall-paused', ...material });
        refuse(socket, 'firewall-paused', done);
        return;
      }
      const payload = serializeRequest({
        method: request.method,
        target: request.target,
        headers: forwardedHeaders(request.headers, url),
        body: request.body,
      });
      forward(
        socket,
        payload,
        () => {
          log({ decision: 'forward', reason: 'forward', ...material });
        },
        done,
      );
    };
    bindCheckedSocket(socket, {
      responseCommitted: () => responseCommitted.has(socket),
      onError: (code) => {
        log({ decision: 'socket', reason: code });
      },
      onData: (chunk) => {
        queue.push(chunk);
      },
    });
    socket.on('end', () => {
      queue.clientEnded();
    });
  },
);

bindGateServer(server, (code) => {
  log({ decision: 'socket', reason: code });
});

server.listen(GATE_PORT, GATE_HOST, () => {
  writeFileSync(path.join(runDir, 'gate-ready'), '1');
});
