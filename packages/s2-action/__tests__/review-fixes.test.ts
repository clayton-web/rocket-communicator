import { execFileSync, spawnSync } from 'node:child_process';
import { connect as connectNet } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer as createTlsServer } from 'node:tls';
import { describe, expect, it } from 'vitest';
import {
  bridgeBinding,
  clearProhibitedAddresses,
  forwardExact,
  issueBridgeTicketFile,
  loadProhibitedAddresses,
  noteBridgeStop,
  sendToBridge,
  startBridgeServer,
} from '../src/bridge.js';
import {
  classifyRequest,
  credentialUrlProblem,
  initiatorFromHeaders,
  isCredentialParam,
  redactDiagnostic,
  redactedUrl,
} from '../src/classify-request.js';
import { CREDENTIAL_URL_CASES } from '../src/credential-url-fixtures.js';
import { matchEffects } from '../src/verify-effects.js';
import { writeStop, stopFile } from '../src/stop.js';
import { addressProblem, isPrivateAddress, loadNetworkDeny } from '../src/destinations.js';
import { requestBytesMatch } from '../src/http-message.js';
import { isLiveHttpTarget } from '../src/live-gate.js';
import { inspectResponse } from '../src/response-policy.js';

const nav = { method: 'GET' as const, initiator: 'navigation' as const };

describe('review regressions', () => {
  it('H1 denies the unspecified address and the ::/96 prefix', () => {
    expect(addressProblem('::')).toBe('private-destination');
    expect(isPrivateAddress('::')).toBe(true);
    expect(isPrivateAddress('::7f00:1')).toBe(true);
    expect(classifyRequest({ ...nav, url: 'https://[::]/' }).forwardable).toBe(false);
    expect(classifyRequest({ ...nav, url: 'https://[::]/', approved: true }).reason).toBe(
      'private-destination',
    );
  });

  it('H1 does not connect when DNS answers ::', async () => {
    const hits = { n: 0 };
    const server = createTlsServer((_socket) => {
      hits.n += 1;
    });
    await new Promise<void>((resolve) => server.listen(0, '::1', () => resolve()));
    const address = server.address();
    const port = address && typeof address === 'object' ? address.port : 0;
    const outcome = await forwardExact({
      bytes: Buffer.from(`GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n`),
      ...nav,
      url: `https://pinned.example:${port}/`,
      resolve: async () => '::',
      proxyEnv: {},
      systemCa: readFileSync('/etc/ssl/certs/ca-certificates.crt'),
    });
    expect(outcome.reason).toBe('private-destination');
    expect(hits.n).toBe(0);
    server.close();
  });

  it('H2 does not forward disguised side-effect links', () => {
    const urls = [
      'https://example.com/unsubscribe.php',
      'https://example.com/un%73ubscribe',
      'https://example.com/unsubscribe;x=1',
      'https://example.com/confirm-email',
      'https://example.com/one-click-unsubscribe',
      'https://example.com/email/unsub',
      'https://example.com/go?do=unsubscribe',
      'https://example.com/verify',
      'https://example.com/activate',
      'https://example.com/rsvp',
      'https://example.com/orders/cancel',
      'https://example.com/cart/add',
      'https://example.com/vote',
    ];
    for (const url of urls) {
      const result = classifyRequest({ ...nav, url, approved: true });
      expect(result.effect, url).toBe('consequential');
      expect(result.forwardable, url).toBe(true);
      expect(classifyRequest({ ...nav, url }).forwardable, url).toBe(false);
    }
    expect(classifyRequest({ ...nav, url: 'https://example.com/news' }).effect).toBe('read_only');
  });

  it('H3 recognizes credential names the writer list missed, and still allows zip_code', () => {
    const names = [
      'accessToken',
      'authToken',
      'auth_code',
      'signature',
      'X-Amz-Signature',
      'key',
      'access_token[]',
      '%43ode',
      '%2543ode',
    ];
    for (const name of names) {
      expect(isCredentialParam(name), name).toBe(true);
      const result = classifyRequest({
        ...nav,
        url: `https://example.com/cb?${name}=s2-secret`,
      });
      expect(result.reason, name).toBe('token-url');
      expect(result.forwardable, name).toBe(false);
    }
    expect(isCredentialParam('zip_code')).toBe(false);
    expect(
      classifyRequest({
        ...nav,
        url: 'https://example.com/cb;access_token=s2-secret',
      }).reason,
    ).toBe('token-url');
  });

  it('H4 refuses a GET when the trusted driver does not supply an initiator', async () => {
    expect(initiatorFromHeaders(new Map([['x-s2-initiator', 'navigation']]))).toBe('unknown');
    expect(classifyRequest({ method: 'GET', url: 'https://example.com/article' })).toMatchObject({
      reason: 'unknown-initiator',
      forwardable: false,
    });
    const outcome = await forwardExact({
      bytes: Buffer.from(
        'GET /article HTTP/1.1\r\nhost: example.com\r\nx-s2-initiator: navigation\r\n\r\n',
      ),
      method: 'GET',
      url: 'https://example.com/article',
      proxyEnv: {},
      resolve: async () => {
        throw new Error('should not resolve');
      },
    });
    expect(outcome.reason).toBe('unknown-initiator');
  });

  it('H5 refuses bytes that are not the classified request', async () => {
    const smuggled = Buffer.from(
      'POST /unsubscribe HTTP/1.1\r\nHost: www.realtor.ca\r\nContent-Length: 0\r\n\r\n',
    );
    expect(requestBytesMatch(smuggled, 'GET', 'https://example.com/')).toBe(false);
    let resolved = 0;
    const outcome = await forwardExact({
      bytes: smuggled,
      method: 'GET',
      url: 'https://example.com/',
      initiator: 'navigation',
      proxyEnv: {},
      resolve: async () => {
        resolved += 1;
        return '203.0.113.10';
      },
    });
    expect(outcome.reason).toBe('bytes-mismatch');
    expect(resolved).toBe(0);
  });

  it('H6 keeps credential values out of logs, errors, and stop files', () => {
    const secret = 's2-fixture-token-value';
    const raw = [
      `https://example.com/cb?access_token=${secret}#access_token=${secret}`,
      `Authorization: Bearer ${secret}`,
      `Cookie: sid=${secret}`,
      `sig=${secret}`,
    ].join('\n');
    const scrubbed = redactDiagnostic(raw);
    expect(scrubbed).not.toContain(secret);
    expect(redactDiagnostic('zip_code=94107')).toContain('94107');
    const fields = redactedUrl(`https://example.com/cb?access_token=${secret}`);
    expect(JSON.stringify(fields)).not.toContain(secret);
    const dir = mkdtempSync(path.join(tmpdir(), 's2-redact-'));
    writeStop(dir, raw);
    const thrown = new Error(redactDiagnostic(raw));
    expect(readFileSync(stopFile(dir), 'utf8')).not.toContain(secret);
    expect(thrown.message).not.toContain(secret);
    const fixturePath = `/submit?token=${secret}`;
    const fixtureUrl = `https://10.88.1.1:8443${fixturePath}`;
    const fixtureLog = JSON.stringify({
      decision: 'refuse',
      reason: 'no-ticket',
      url: redactDiagnostic(fixtureUrl),
      path: redactDiagnostic(fixturePath),
      ...redactedUrl(fixtureUrl),
    });
    expect(fixtureLog).not.toContain(secret);
    expect(fixtureLog).toContain('/submit');
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses unsubscribe, confirmation, and token links before any connection', async () => {
    const cases = [
      ['https://example.com/unsubscribe', '/unsubscribe', 'unsubscribe'],
      ['https://example.com/confirm-email', '/confirm-email', 'confirm'],
      [
        'https://example.com/cb?access_token=s2-fixture-token-value',
        '/cb?access_token=s2-fixture-token-value',
        'token-url',
      ],
    ] as const;
    for (const [url, target, reason] of cases) {
      let dialed = 0;
      const outcome = await forwardExact({
        bytes: Buffer.from(`GET ${target} HTTP/1.1\r\nhost: example.com\r\n\r\n`),
        method: 'GET',
        initiator: 'navigation',
        url,
        proxyEnv: {},
        resolve: async () => {
          dialed += 1;
          return '203.0.113.10';
        },
      });
      expect(outcome.decision, url).toBe('refused');
      expect(outcome.reason, url).toBe(reason);
      expect(dialed, url).toBe(0);
      expect(JSON.stringify(outcome)).not.toContain('s2-fixture-token-value');
    }
  });

  it('M1 applies the guest deny file and remembered prohibited addresses', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 's2-deny-'));
    const denyFile = path.join(dir, 'network-deny');
    writeFileSync(denyFile, 'gateway 203.0.113.77\nmac-lan 198.51.100.0/24\n');
    expect(loadNetworkDeny(denyFile).gateways).toEqual(['203.0.113.77']);
    const gateway = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: 'https://pinned.example/',
      denyFile,
      resolve: async () => '203.0.113.77',
      proxyEnv: {},
    });
    expect(gateway.reason).toBe('host-gateway');
    await loadProhibitedAddresses(async (host) =>
      host.endsWith('realtor.ca') ? '203.0.113.60' : '203.0.113.9',
    );
    const learned = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: 'https://pinned.example/',
      resolve: async () => '203.0.113.60',
      proxyEnv: {},
    });
    expect(learned.reason).toBe('prohibited-ip');
    clearProhibitedAddresses();
    rmSync(dir, { recursive: true, force: true });
  });

  it('M2 makes a challenge stop binding for later requests in the run', async () => {
    expect(
      inspectResponse({
        status: 503,
        body: 'Just a moment...',
        headers: 'cf-mitigated: challenge',
      }).action,
    ).toBe('stop');
    const dir = mkdtempSync(path.join(tmpdir(), 's2-stop-'));
    const stopFile = path.join(dir, 'bridge-stop');
    const server = await hangOrReply(
      'HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nCAPTCHA',
    );
    const first = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: `https://pinned.example:${server.port}/`,
      stopFile,
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
    });
    expect(first.decision).toBe('stop');
    const second = await forwardExact({
      bytes: Buffer.from('GET /news HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: `https://pinned.example:${server.port}/news`,
      stopFile,
      resolve: async () => {
        throw new Error('stopped run must not resolve');
      },
      proxyEnv: {},
    });
    expect(second.reason).toBe('stopped');
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('M3 denies carrier-grade NAT, documentation, and translation ranges', () => {
    for (const ip of [
      '100.100.100.200',
      '198.18.0.1',
      '192.0.0.8',
      '224.0.0.1',
      '240.0.0.1',
      '64:ff9b::1',
      '2002:c000:201::',
      '2001:0:1::1',
      'ff02::1',
    ]) {
      expect(addressProblem(ip), ip).toBe('private-destination');
    }
  });

  it('M4 reports outcome_uncertain when an approved send does not finish', async () => {
    const server = await hangOrReply(null);
    const bytes = Buffer.from(
      'POST /submit HTTP/1.1\r\nhost: pinned.example\r\ncontent-length: 4\r\n\r\nbody',
    );
    const uncertainUrl = `https://pinned.example:${server.port}/submit`;
    const uncertainDir = mkdtempSync(path.join(tmpdir(), 's2-ticket-'));
    const uncertain = await forwardExact({
      bytes,
      method: 'POST',
      initiator: 'navigation',
      url: uncertainUrl,
      approved: true,
      stopFile: path.join(uncertainDir, 'bridge-stop'),
      ticketDir: uncertainDir,
      ticketId: issueBridgeTicketFile(
        uncertainDir,
        bridgeBinding({ method: 'POST', url: uncertainUrl, bytes }),
      ),
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
      timeoutMs: 200,
    });
    expect(uncertain.decision).toBe('uncertain');
    expect(uncertain.reason).toBe('outcome-uncertain');
    const refused = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: `https://pinned.example:${server.port}/`,
      approved: false,
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
      timeoutMs: 200,
    });
    expect(refused.decision).toBe('refused');
    server.close();
    rmSync(uncertainDir, { recursive: true, force: true });
  });

  it('L1 rejects a malformed bridge frame without reading an unbounded body', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 's2-frame-'));
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, { proxyEnv: {}, prohibitedResolve: null });
    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connectNet(sock);
      const chunks: Buffer[] = [];
      socket.on('connect', () => socket.end(Buffer.from('NOTAFRAME')));
      socket.on('data', (chunk) => chunks.push(chunk));
      socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      socket.on('error', reject);
    });
    expect(answer).toContain('bad-frame');
    await bridge.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('R1 decodes a credential name before trimming it', () => {
    for (const name of ['%20code', 'code%20', '+code']) {
      expect(isCredentialParam(name), name).toBe(true);
      const result = classifyRequest({
        ...nav,
        url: `https://example.com/cb?${name}=abc`,
      });
      expect(result.reason, name).toBe('token-url');
      expect(result.forwardable, name).toBe(false);
    }
  });

  it('passes every shared credential URL case, including fragment routes', () => {
    for (const item of CREDENTIAL_URL_CASES) {
      expect(credentialUrlProblem(item.url), item.problem ?? 'clean').toBe(item.problem);
      if (item.problem === 'userinfo') {
        expect(classifyRequest({ ...nav, url: item.url }).reason).toBe('userinfo');
        continue;
      }
      const publicUrl = item.url.replace('10.88.1.1:8443', 'example.com');
      const result = classifyRequest({ ...nav, url: publicUrl });
      if (item.problem === null) {
        expect(result.effect, item.problem ?? 'clean').toBe('read_only');
      } else {
        expect(result.reason, item.problem).toBe('token-url');
        expect(result.forwardable, item.problem).toBe(false);
      }
    }
  });

  it('R3 redacts path session ids, bearer values, header keys, and URL userinfo', () => {
    const secret = 's2-fixture-token-value';
    const raw = [
      `https://example.com/a;jsessionid=${secret}`,
      `Bearer ${secret}`,
      `X-Api-Key: ${secret}`,
      `https://user:${secret}@example.com/a`,
    ].join('\n');
    const scrubbed = redactDiagnostic(raw);
    expect(scrubbed).not.toContain(secret);
    expect(isCredentialParam('jsessionid')).toBe(true);
    expect(isCredentialParam('sid')).toBe(true);
    expect(isCredentialParam('private_key')).toBe(true);
    expect(isCredentialParam('secret_key')).toBe(true);
    expect(isCredentialParam('access_key')).toBe(true);
    expect(isCredentialParam('AWSAccessKeyId')).toBe(true);
    expect(isCredentialParam('zip_code')).toBe(false);
  });

  it('R4 reports uncertain when an approved send gets no HTTP status', async () => {
    const bytes = Buffer.from(
      'POST /submit HTTP/1.1\r\nhost: pinned.example\r\ncontent-length: 4\r\n\r\nbody',
    );
    const ticketDir = mkdtempSync(path.join(tmpdir(), 's2-r4-'));
    for (const mode of ['destroy', 'empty', 'invalid'] as const) {
      const server = await hangOrReply(mode);
      const url = `https://pinned.example:${server.port}/submit`;
      const outcome = await forwardExact({
        bytes,
        method: 'POST',
        initiator: 'navigation',
        url,
        approved: true,
        stopFile: path.join(ticketDir, 'bridge-stop'),
        ticketDir,
        ticketId: issueBridgeTicketFile(ticketDir, bridgeBinding({ method: 'POST', url, bytes })),
        systemCa: server.ca,
        resolve: async () => '203.0.113.10',
        proxyEnv: {},
        timeoutMs: 2_000,
      });
      expect(outcome.decision, mode).toBe('uncertain');
      expect(outcome.reason, mode).toBe('outcome-uncertain');
      server.close();
    }
    rmSync(ticketDir, { recursive: true, force: true });
  });

  it('keeps a bare query flag so the effect still matches', () => {
    const url = 'https://10.88.1.1:8443/submit?flag&a=1';
    const logged = redactDiagnostic(url);
    expect(logged).toContain('?flag&a=1');
    expect(logged).not.toContain('flag=');
    const matched = matchEffects(
      [
        {
          kind: 'effect',
          method: 'POST',
          path: '/submit?flag&a=1',
          bodySha256: 'aa',
          cookieSha256: 'bb',
          contentType: 'text/plain',
        },
      ],
      [
        {
          decision: 'forward',
          digest: 'dd',
          method: 'POST',
          url: logged,
          bodySha256: 'aa',
          cookieSha256: 'bb',
          contentType: 'text/plain',
        },
      ],
      new Set(['dd']),
    );
    expect(matched).toEqual({ ok: true });
  });

  it('refuses a second bridge-socket request after the gate records a stop', async () => {
    const hits = { n: 0 };
    const server = await hangOrReply('count-captcha', () => {
      hits.n += 1;
    });
    const dir = mkdtempSync(path.join(tmpdir(), 's2-bridge-stop-'));
    const stop = path.join(dir, 'bridge-stop');
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, {
      prohibitedResolve: null,
      runs: { host: { stopFile: stop } },
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
    });
    const first = await sendToBridge(sock, {
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'host',
    });
    expect(first.decision).toBe('stop');
    noteBridgeStop(stop, first.reason);
    expect(existsSync(stop)).toBe(true);
    const second = await sendToBridge(sock, {
      bytes: Buffer.from('GET /news HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/news`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'host',
    });
    expect(second.reason).toBe('stopped');
    expect(hits.n).toBe(1);
    await bridge.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('treats encoded slashes and action verbs as side effects', () => {
    for (const url of [
      'https://example.com/go%2funsubscribe',
      'https://example.com/unsubscribed',
      'https://example.com/unsubscribe123',
      'https://example.com/approve',
      'https://example.com/accept',
      'https://example.com/subscribe',
      'https://example.com/pay',
      'https://example.com/checkout',
    ]) {
      expect(classifyRequest({ ...nav, url }).forwardable, url).toBe(false);
    }
  });

  it('rejects a duplicate host, transfer-encoding, or authorization on the wire', () => {
    const url = 'https://example.com/submit';
    const base = 'POST /submit HTTP/1.1\r\nhost: example.com\r\ncontent-length: 0\r\n\r\n';
    expect(requestBytesMatch(Buffer.from(base), 'POST', url)).toBe(true);
    expect(
      requestBytesMatch(
        Buffer.from(
          'POST /submit HTTP/1.1\r\nhost: example.com\r\nhost: evil.example\r\ncontent-length: 0\r\n\r\n',
        ),
        'POST',
        url,
      ),
    ).toBe(false);
    expect(
      requestBytesMatch(
        Buffer.from(
          'POST /submit HTTP/1.1\r\nhost: example.com\r\ntransfer-encoding: chunked\r\ncontent-length: 0\r\n\r\n',
        ),
        'POST',
        url,
      ),
    ).toBe(false);
    expect(
      requestBytesMatch(
        Buffer.from(
          'POST /submit HTTP/1.1\r\nhost: example.com\r\nauthorization: Bearer abc\r\ncontent-length: 0\r\n\r\n',
        ),
        'POST',
        url,
      ),
    ).toBe(false);
  });

  it('M5 rejects a forged approval frame and a replayed ticket', async () => {
    const server = await hangOrReply(
      'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
    );
    const dir = mkdtempSync(path.join(tmpdir(), 's2-forged-'));
    const ticketDir = path.join(dir, 'tickets');
    const stopFile = path.join(dir, 'bridge-stop');
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, {
      prohibitedResolve: null,
      runs: { host: { stopFile, ticketDir } },
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
    });
    const bytes = Buffer.from(
      'POST /submit HTTP/1.1\r\nhost: pinned.example\r\ncontent-length: 4\r\n\r\nbody',
    );
    const url = `https://pinned.example:${server.port}/submit`;
    const forged = await sendToBridge(sock, {
      bytes,
      method: 'POST',
      url,
      approved: true,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'host',
    });
    expect(forged).toMatchObject({ decision: 'refused', reason: 'forged-approval' });
    const ticketId = issueBridgeTicketFile(
      ticketDir,
      bridgeBinding({ method: 'POST', url, bytes }),
    );
    const first = await sendToBridge(sock, {
      bytes,
      method: 'POST',
      url,
      approved: true,
      initiator: 'navigation',
      fromServiceWorker: false,
      ticketId,
      runId: 'host',
    });
    expect(first.decision).toBe('forwarded');
    const replay = await sendToBridge(sock, {
      bytes,
      method: 'POST',
      url,
      approved: true,
      initiator: 'navigation',
      fromServiceWorker: false,
      ticketId,
      runId: 'host',
    });
    expect(replay).toMatchObject({ decision: 'refused', reason: 'replayed-ticket' });
    const wrongSock = path.join(dir, 'wrong.sock');
    const wrong = await startBridgeServer(wrongSock, {
      prohibitedResolve: null,
      runs: { host: { stopFile, ticketDir } },
      gateUid: 0,
      readPeerUid: () => 1,
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
    });
    const mismatched = await sendToBridge(wrongSock, {
      bytes,
      method: 'POST',
      url,
      approved: true,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'host',
      ticketId: issueBridgeTicketFile(ticketDir, bridgeBinding({ method: 'POST', url, bytes })),
    });
    expect(mismatched).toMatchObject({ decision: 'refused', reason: 'peer' });
    await bridge.close();
    await wrong.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a frame that names no run instead of using a shared stop file', async () => {
    const server = await hangOrReply(
      'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
    );
    const dir = mkdtempSync(path.join(tmpdir(), 's2-norun-'));
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, {
      prohibitedResolve: null,
      runs: { host: { stopFile: path.join(dir, 'bridge-stop') } },
      systemCa: server.ca,
      resolve: async () => {
        throw new Error('a frame with no run must not resolve');
      },
      proxyEnv: {},
    });
    const refused = await sendToBridge(sock, {
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
    });
    expect(refused).toMatchObject({ decision: 'refused', reason: 'missing-run' });
    await bridge.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('M2-a keeps one run stop from stopping another run', async () => {
    const hits = { n: 0 };
    const server = await hangOrReply('count-captcha', () => {
      hits.n += 1;
    });
    const dir = mkdtempSync(path.join(tmpdir(), 's2-runs-'));
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, {
      prohibitedResolve: null,
      runs: {
        alpha: { stopFile: path.join(dir, 'alpha-stop') },
        beta: { stopFile: path.join(dir, 'beta-stop'), ticketDir: path.join(dir, 'beta-tickets') },
      },
      systemCa: server.ca,
      resolve: async () => '203.0.113.10',
      proxyEnv: {},
    });
    const stopped = await sendToBridge(sock, {
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'alpha',
    });
    expect(stopped.decision).toBe('stop');
    const again = await sendToBridge(sock, {
      bytes: Buffer.from('GET /more HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/more`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'alpha',
    });
    expect(again.reason).toBe('stopped');
    expect(hits.n).toBe(1);
    const other = await sendToBridge(sock, {
      bytes: Buffer.from('GET /news HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: `https://pinned.example:${server.port}/news`,
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'beta',
    });
    expect(other.decision).toBe('stop');
    expect(hits.n).toBe(2);
    const bytes = Buffer.from(
      'POST /submit HTTP/1.1\r\nhost: pinned.example\r\ncontent-length: 4\r\n\r\nbody',
    );
    const url = `https://pinned.example:${server.port}/submit`;
    const unwired = await sendToBridge(sock, {
      bytes,
      method: 'POST',
      url,
      approved: true,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'gamma',
      ticketId: issueBridgeTicketFile(
        path.join(dir, 'beta-tickets'),
        bridgeBinding({ method: 'POST', url, bytes }),
      ),
    });
    expect(unwired).toMatchObject({ decision: 'refused', reason: 'stop-unwired' });
    await bridge.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('L2 does not treat a query containing :// as a live absolute URL', () => {
    expect(isLiveHttpTarget('https://example.com/a')).toBe(true);
    expect(isLiveHttpTarget('http://example.com/a')).toBe(true);
    expect(isLiveHttpTarget('/submit?next=https://example.com/')).toBe(false);
  });
});

function hangOrReply(
  response: string | null | 'destroy' | 'empty' | 'invalid' | 'count-captcha',
  onHit?: () => void,
): Promise<{
  port: number;
  ca: Buffer;
  close: () => void;
}> {
  const dir = mkdtempSync(path.join(tmpdir(), 's2-hang-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      'k.pem',
      '-out',
      'c.pem',
      '-days',
      '2',
      '-nodes',
      '-subj',
      '/CN=pinned.example',
      '-addext',
      'subjectAltName=DNS:pinned.example',
    ],
    { cwd: dir, stdio: 'pipe' },
  );
  const key = readFileSync(path.join(dir, 'k.pem'));
  const cert = readFileSync(path.join(dir, 'c.pem'));
  const added = spawnSync('sudo', ['ip', 'addr', 'add', '203.0.113.10/32', 'dev', 'lo'], {
    encoding: 'utf8',
  });
  if (
    added.status !== 0 &&
    !`${added.stderr}`.includes('exists') &&
    !`${added.stderr}`.includes('assigned')
  ) {
    throw new Error(added.stderr || added.stdout);
  }
  const server = createTlsServer({ key, cert }, (socket) => {
    if (response === 'destroy') {
      socket.once('data', () => socket.destroy());
      return;
    }
    if (response === 'empty') {
      socket.once('data', () => socket.end());
      return;
    }
    if (response === 'invalid') {
      socket.once('data', () => socket.end('not-http'));
      return;
    }
    if (response === 'count-captcha') {
      onHit?.();
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nCAPTCHA');
      return;
    }
    if (response) socket.end(response);
  });
  return new Promise((resolve) => {
    server.listen(0, '203.0.113.10', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      resolve({
        port,
        ca: cert,
        close: () => {
          server.close();
          rmSync(dir, { recursive: true, force: true });
        },
      });
    });
  });
}
