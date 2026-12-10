import { execFileSync, spawnSync } from 'node:child_process';
import { connect as connectNet } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer as createTlsServer } from 'node:tls';
import { describe, expect, it } from 'vitest';
import {
  clearProhibitedAddresses,
  forwardExact,
  loadProhibitedAddresses,
  startBridgeServer,
} from '../src/bridge.js';
import {
  classifyRequest,
  initiatorFromHeaders,
  isCredentialParam,
  redactDiagnostic,
  redactedUrl,
} from '../src/classify-request.js';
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
    const uncertain = await forwardExact({
      bytes,
      method: 'POST',
      initiator: 'navigation',
      url: `https://pinned.example:${server.port}/submit`,
      approved: true,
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
  });

  it('L1 rejects a malformed bridge frame without reading an unbounded body', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 's2-frame-'));
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, { proxyEnv: {} });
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

  it('L2 does not treat a query containing :// as a live absolute URL', () => {
    expect(isLiveHttpTarget('https://example.com/a')).toBe(true);
    expect(isLiveHttpTarget('http://example.com/a')).toBe(true);
    expect(isLiveHttpTarget('/submit?next=https://example.com/')).toBe(false);
  });
});

function hangOrReply(response: string | null): Promise<{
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
