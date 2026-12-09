import { connect, createServer } from 'node:tls';
import { appendFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { actionDigest } from './binding.js';
import { GATE_HOST, GATE_ORIGIN, GATE_PORT } from './ids.js';
import { serializeRequest, tryParseRequest } from './http-message.js';
import { applyControls, decide, type ControlRecord, type Ticket } from './tickets.js';

const runDir = process.argv[2];
if (!runDir) throw new Error('gate requires a run directory');

const tickets = new Map<string, Ticket>();
const ca = readFileSync(path.join(runDir, 'certs', 'ca.pem'));
const sock = path.join(runDir, 'private', 'fixture.sock');
const logPath = path.join(runDir, 'gate.log');

function log(record: Record<string, string>): void {
  appendFileSync(logPath, `${JSON.stringify(record)}\n`);
}

function loadControls(): ControlRecord[] {
  const dir = path.join(runDir, 'control');
  const records: ControlRecord[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (!stat.isFile()) continue;
    const kind = name.startsWith('issue-')
      ? 'issue'
      : name.startsWith('arm-')
        ? 'arm'
        : name.startsWith('cancel-')
          ? 'cancel'
          : null;
    if (!kind) continue;
    let parsed: {
      id?: string;
      digest?: string;
      expiresAt?: number;
      nonce?: string;
      reason?: string;
    };
    try {
      parsed = JSON.parse(readFileSync(full, 'utf8')) as typeof parsed;
    } catch {
      continue;
    }
    if (!parsed.id) continue;
    records.push({
      kind,
      uid: stat.uid,
      id: parsed.id,
      digest: parsed.digest,
      expiresAt: parsed.expiresAt,
      nonce: parsed.nonce,
      reason: parsed.reason,
    });
  }
  return records;
}

function refuse(socket: import('node:tls').TLSSocket, reason: string): void {
  socket.end(
    `HTTP/1.1 403 Forbidden\r\nx-s2-reason: ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
  );
}

function forward(socket: import('node:tls').TLSSocket, payload: Buffer, onSent: () => void): void {
  const upstream = connect(
    { path: sock, ca, servername: 'fixture', rejectUnauthorized: true },
    () => {
      onSent();
      upstream.write(payload);
    },
  );
  upstream.on('data', (chunk) => socket.write(chunk));
  upstream.on('end', () => socket.end());
  upstream.on('error', () => {
    refuse(socket, 'upstream');
  });
}

const server = createServer(
  {
    key: readFileSync(path.join(runDir, 'certs', 'gate.key')),
    cert: readFileSync(path.join(runDir, 'certs', 'gate.pem')),
  },
  (socket) => {
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on('data', (chunk) => {
      if (handled) return;
      buffer = Buffer.concat([buffer, chunk]);
      const request = tryParseRequest(buffer);
      if (request === null) return;
      handled = true;
      if (request === 'too-large') {
        refuse(socket, 'too-large');
        return;
      }
      if (request.method === 'CONNECT') {
        log({ decision: 'refuse', reason: 'connect' });
        refuse(socket, 'connect');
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
          headers: [...request.headers].filter(([name]) => name !== 'x-s2-dispatch'),
          body: request.body,
        });
        log({ decision: 'allow-get', path: request.target });
        forward(socket, payload, () => undefined);
        return;
      }
      const cookie = request.headers.get('cookie') ?? '';
      const contentType = request.headers.get('content-type') ?? '';
      const url = `${GATE_ORIGIN}${request.target}`;
      const bound = actionDigest({
        method: request.method,
        url,
        body: request.body,
        contentType,
        cookie,
      });
      const nonce = request.headers.get('x-s2-dispatch') ?? null;
      const decision = decide(tickets, { digest: bound.digest, nonce, now: Date.now() });
      const material = {
        digest: bound.digest,
        method: request.method,
        url,
        bodySha256: bound.bodySha256,
        cookieSha256: bound.cookieSha256,
        contentType: contentType.trim(),
      };
      if (!decision.allow || !decision.id) {
        log({ decision: 'refuse', reason: decision.reason, ...material });
        refuse(socket, decision.reason);
        return;
      }
      const ticket = tickets.get(decision.id);
      if (!ticket) {
        log({ decision: 'refuse', reason: 'no-ticket', ...material });
        refuse(socket, 'no-ticket');
        return;
      }
      ticket.consumed = true;
      const headers = [...request.headers].filter(
        ([name]) => name !== 'x-s2-dispatch' && name !== 'connection',
      );
      headers.push(['connection', 'close']);
      const payload = serializeRequest({
        method: request.method,
        target: request.target,
        headers,
        body: request.body,
      });
      forward(socket, payload, () => {
        log({ decision: 'forward', reason: 'forward', ...material });
      });
    });
  },
);

server.listen(GATE_PORT, GATE_HOST, () => {
  writeFileSync(path.join(runDir, 'gate-ready'), '1');
});
