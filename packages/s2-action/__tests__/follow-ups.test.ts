import { createServer, type Server } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clearProhibitedAddresses,
  forwardExact,
  loadProhibitedAddresses,
  prohibitedLookupNames,
  sendToBridge,
  startBridgeServer,
} from '../src/bridge.js';
import { classifyRequest, isCredentialParam, redactDiagnostic } from '../src/classify-request.js';
import {
  initiatorFromDriver,
  takeLiveInitiator,
  writeLiveInitiator,
} from '../src/live-initiator.js';
import { prohibitedSource } from '../src/prohibited-sources.js';
import { addressProblem } from '../src/destinations.js';
import { decimalContentLength, requestBytesMatch, tryParseRequest } from '../src/http-message.js';
import { deliverToGate, handleBrowserRoute, liveResponse } from '../src/live-browser.js';
import { writeTelemetry } from '../src/record.js';
import { stopFile, writeStop } from '../src/stop.js';

const nav = { method: 'GET' as const, initiator: 'navigation' as const };

function listen(): Promise<{ server: Server; port: number; hits: () => number }> {
  const hits = { n: 0 };
  const server = createServer((socket) => {
    hits.n += 1;
    socket.on('data', () => {
      socket.end('HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      resolve({ server, port, hits: () => hits.n });
    });
  });
}

describe('egress follow-ups', () => {
  it('M1-a denies a prohibited address on the direct path and the bridge socket', async () => {
    const names = prohibitedLookupNames();
    expect(names).toContain('realtor.ca');
    expect(names).toContain('www.realtor.ca');
    const seen: string[] = [];
    await loadProhibitedAddresses(async (host) => {
      seen.push(host);
      if (host === 'www.realtor.ca') return '203.0.113.60';
      throw new Error('fixture');
    });
    expect(seen).toContain('www.realtor.ca');
    expect(seen).toContain('realtor.ca');
    const direct = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: 'https://pinned.example/',
      resolve: async () => '203.0.113.60',
      proxyEnv: {},
    });
    expect(direct).toMatchObject({ decision: 'refused', reason: 'prohibited-ip' });
    const dir = mkdtempSync(path.join(tmpdir(), 's2-prohibited-'));
    const sock = path.join(dir, 'bridge.sock');
    const bridge = await startBridgeServer(sock, {
      prohibitedResolve: async (host) => {
        if (host === 'www.craigslist.org') return '203.0.113.61';
        throw new Error('fixture');
      },
      resolve: async () => '203.0.113.61',
      proxyEnv: {},
      runs: { host: { stopFile: path.join(dir, 'bridge-stop') } },
    });
    const viaSocket = await sendToBridge(sock, {
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      method: 'GET',
      url: 'https://pinned.example/',
      approved: false,
      initiator: 'navigation',
      fromServiceWorker: false,
      runId: 'host',
    });
    expect(viaSocket).toMatchObject({ decision: 'refused', reason: 'prohibited-ip' });
    expect(classifyRequest({ ...nav, url: 'https://www.realtor.ca/listing' }).forwardable).toBe(
      false,
    );
    await bridge.close();
    clearProhibitedAddresses();
    rmSync(dir, { recursive: true, force: true });
  });

  it('N1 sends a chromium live URL through the gate and does not dial the destination', async () => {
    const destination = await listen();
    const gate = await listen();
    const decision = handleBrowserRoute({
      method: 'GET',
      url: 'https://pinned.example/news',
      headers: { 'x-s2-initiator': 'navigation', cookie: 'sid=fixture' },
      body: Buffer.alloc(0),
    });
    expect(decision.action).toBe('bridge');
    if (decision.action !== 'bridge') throw new Error('bridge');
    expect(decision.bytes.toString('latin1')).toContain('GET https://pinned.example/news HTTP/1.1');
    expect(decision.bytes.toString('latin1')).not.toContain('x-s2-initiator');
    const reply = await deliverToGate(decision.bytes, {
      host: '127.0.0.1',
      port: gate.port,
      allowedHost: '127.0.0.1',
    });
    expect(reply.toString('latin1')).toContain('204');
    expect(gate.hits()).toBe(1);
    await expect(
      deliverToGate(decision.bytes, {
        host: '203.0.113.50',
        port: destination.port,
        allowedHost: '127.0.0.1',
      }),
    ).rejects.toThrow(/direct-egress/);
    expect(destination.hits()).toBe(0);
    expect(
      handleBrowserRoute({
        method: 'GET',
        url: 'http://pinned.example/',
        headers: {},
        body: Buffer.alloc(0),
      }).action,
    ).toBe('block');
    destination.server.close();
    gate.server.close();
  });

  it('N2 denies IPv4-mapped addresses before a connection', async () => {
    expect(addressProblem('::ffff:127.0.0.1')).toBe('private-destination');
    expect(addressProblem('::ffff:10.1.2.3')).toBe('private-destination');
    expect(addressProblem('::ffff:169.254.169.254')).toBe('private-destination');
    expect(addressProblem('::ffff:8.8.8.8')).toBeNull();
    expect(addressProblem('::ffff:7f00:1')).toBe('private-destination');
    expect(addressProblem('::ffff:cb00:713c', { prohibitedIps: ['203.0.113.60'] })).toBe(
      'prohibited-ip',
    );
    expect(addressProblem('::ffff:0:203.0.113.60', { prohibitedIps: ['203.0.113.60'] })).toBe(
      'prohibited-ip',
    );
    let dialed = 0;
    const outcome = await forwardExact({
      bytes: Buffer.from('GET / HTTP/1.1\r\nhost: pinned.example\r\n\r\n'),
      ...nav,
      url: 'https://pinned.example/',
      resolve: async () => {
        dialed += 1;
        return '::ffff:169.254.169.254';
      },
      proxyEnv: {},
      timeoutMs: 200,
    });
    expect(outcome.reason).toBe('private-destination');
    expect(dialed).toBe(1);
  });

  it('keeps hyphenated slugs and postal_code readable, and holds the new action words', () => {
    for (const url of [
      'https://example.com/add-on',
      'https://example.com/add-ons-for-your-home',
      'https://example.com/pay-rent-on-time',
      'https://example.com/vote-for-best-cafe',
      'https://example.com/events/rsvp-list',
      'https://example.com/how-to-book',
      'https://example.com/best-practices',
      'https://example.com/form?postal_code=94107',
      'https://example.com/form?country_code=US',
      'https://example.com/form?sort_key=name',
    ]) {
      expect(classifyRequest({ ...nav, url }).effect, url).toBe('read_only');
    }
    expect(isCredentialParam('postal_code')).toBe(false);
    expect(isCredentialParam('country_code')).toBe(false);
    expect(isCredentialParam('sort_key')).toBe(false);
    expect(redactDiagnostic('postal_code=94107')).toContain('94107');
    expect(redactDiagnostic('country_code=US')).toContain('US');
    for (const url of [
      'https://example.com/book',
      'https://example.com/book-now',
      'https://example.com/pay-now',
      'https://example.com/cart/add-item',
      'https://example.com/register',
      'https://example.com/password-reset',
      'https://example.com/revoke',
      'https://example.com/decline',
      'https://example.com/reject',
      'https://example.com/cart/add',
      'https://example.com/confirm-email',
    ]) {
      const result = classifyRequest({ ...nav, url });
      expect(result.effect, url).toBe('consequential');
      expect(result.forwardable, url).toBe(false);
    }
  });

  it('treats PHPSESSID, auth, csrf, and nonce as sensitive and redacts JSON and api_key forms', () => {
    for (const name of [
      'PHPSESSID',
      'PhpSessId',
      'auth',
      'csrf',
      'nonce',
      '_wpnonce',
      'authorization',
    ]) {
      expect(isCredentialParam(name), name).toBe(true);
      expect(
        classifyRequest({ ...nav, url: `https://example.com/cb?${name}=s2-secret` }).reason,
      ).toBe('token-url');
    }
    expect(isCredentialParam('author')).toBe(false);
    const secret = 's2-json-secret';
    const scrubbed = redactDiagnostic(
      `{"api_key":"${secret}","postal_code":"94107"}\napi_key: ${secret}\n{"api_key":"pre\\"${secret}"}\n{api_key: ${secret}}\n`,
    );
    expect(scrubbed).not.toContain(secret);
    expect(scrubbed).toContain('94107');
    const nested = redactDiagnostic('{"data":{"password":"SEKRET1"}}');
    expect(nested).not.toContain('SEKRET1');
    const listed = redactDiagnostic('{"items":[{"api_key":"SEKRET2"},{"note":"keep-me"}]}');
    expect(listed).not.toContain('SEKRET2');
    expect(listed).toContain('keep-me');
  });

  it('rejects method override, upgrade, duplicate content-length, and 1e308 at the bytes', () => {
    const override = Buffer.from(
      'POST /news HTTP/1.1\r\nhost: example.com\r\nX-HTTP-Method-Override: DELETE\r\n\r\n',
    );
    const upgrade = Buffer.from(
      'GET /news HTTP/1.1\r\nhost: example.com\r\nUpgrade: websocket\r\n\r\n',
    );
    const duplicate = Buffer.from(
      'POST /news HTTP/1.1\r\nhost: example.com\r\nContent-Length: 0\r\nContent-Length: 5\r\n\r\n',
    );
    const scientific = Buffer.from(
      'POST /news HTTP/1.1\r\nhost: example.com\r\nContent-Length: 1e308\r\n\r\n',
    );
    const methodAlias = Buffer.from(
      'POST /news HTTP/1.1\r\nhost: example.com\r\nX-HTTP-Method: PUT\r\n\r\n',
    );
    const methodOverride = Buffer.from(
      'POST /news HTTP/1.1\r\nhost: example.com\r\nX-Method-Override: PUT\r\n\r\n',
    );
    const emptyName = Buffer.from('POST /news HTTP/1.1\r\nhost: example.com\r\n: nope\r\n\r\n');
    for (const bytes of [
      override,
      upgrade,
      duplicate,
      scientific,
      methodAlias,
      methodOverride,
      emptyName,
    ]) {
      expect(requestBytesMatch(bytes, 'POST', 'https://example.com/news')).toBe(false);
      expect(tryParseRequest(bytes)).toBe('bad-framing');
    }
    expect(decimalContentLength('1e308')).toBeNull();
    expect(decimalContentLength('4')).toBe(4);
  });

  it('keeps a page header from becoming a navigation and strips trailing dots', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 's2-init-'));
    expect(
      initiatorFromDriver({
        recorded: null,
        isNavigationRequest: false,
        resourceType: 'fetch',
      }),
    ).toBe('unknown');
    expect(
      initiatorFromDriver({
        recorded: null,
        isNavigationRequest: true,
        resourceType: 'document',
      }),
    ).toBe('unknown');
    expect(
      initiatorFromDriver({
        recorded: 'navigation',
        isNavigationRequest: true,
        resourceType: 'document',
      }),
    ).toBe('navigation');
    expect(
      initiatorFromDriver({
        recorded: 'form',
        isNavigationRequest: true,
        resourceType: 'document',
      }),
    ).toBe('form');
    expect(takeLiveInitiator(dir, 'GET', 'https://example.com/article', Buffer.alloc(0))).toBe(
      'unknown',
    );
    writeLiveInitiator(dir, 'GET', 'https://example.com/article', Buffer.alloc(0), 'navigation');
    expect(takeLiveInitiator(dir, 'GET', 'https://example.com/article', Buffer.alloc(0))).toBe(
      'navigation',
    );
    expect(takeLiveInitiator(dir, 'GET', 'https://example.com/article', Buffer.alloc(0))).toBe(
      'unknown',
    );
    expect(classifyRequest({ method: 'GET', url: 'https://example.com/article' }).reason).toBe(
      'unknown-initiator',
    );
    expect(
      classifyRequest({
        method: 'GET',
        url: 'https://example.com/article',
        initiator: 'form',
      }).reason,
    ).toBe('get-form');
    expect(prohibitedSource('realtor.ca..')?.id).toBe('mls');
    expect(prohibitedSource('paragonrels.com..')?.id).toBe('paragon');
    expect(prohibitedSource('www.realtor.ca...')?.id).toBe('mls');
    rmSync(dir, { recursive: true, force: true });
  });

  it('times out a startup DNS lookup and keeps a live response body as bytes', async () => {
    clearProhibitedAddresses();
    const started = Date.now();
    const loaded = await loadProhibitedAddresses(() => new Promise(() => undefined), 20);
    expect(loaded).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_500);
    const pixels = Buffer.from([0xff, 0xfe, 0x80]);
    const raw = Buffer.concat([
      Buffer.from(
        'HTTP/1.1 200 OK\r\ncontent-type: image/png\r\nset-cookie: secret=1\r\n\r\n',
        'latin1',
      ),
      pixels,
    ]);
    const rendered = liveResponse(raw);
    expect(rendered.body.equals(pixels)).toBe(true);
    expect(rendered.headers['content-type']).toBe('image/png');
    expect(rendered.headers['set-cookie']).toBeUndefined();
    const binary = handleBrowserRoute({
      method: 'POST',
      url: 'https://pinned.example/news',
      headers: { 'content-type': 'application/octet-stream', 'x-s2-initiator': 'form' },
      body: pixels,
    });
    expect(binary.action).toBe('bridge');
    if (binary.action !== 'bridge') throw new Error('bridge');
    expect(binary.bytes.subarray(binary.bytes.length - 3).equals(pixels)).toBe(true);
    expect(binary.bytes.toString('latin1')).not.toContain('x-s2-initiator');
    const source = readFileSync(new URL('../src/chrome-session.ts', import.meta.url), 'utf8');
    expect(source).toContain("serviceWorkers: 'block'");
  });

  it('replaces an over-nested diagnostic and still writes the STOP marker', () => {
    const secrets = ['s2-deep-password', 's2-deep-token', 's2-deep-bearer', 's2-deep-phpsessid'];
    const core = [
      `password=${secrets[0]}`,
      `token=${secrets[1]}`,
      `Bearer ${secrets[2]}`,
      `PHPSESSID=${secrets[3]}`,
    ].join(' ');
    const nest = (levels: number): string => {
      const parts = new Array<string>(levels * 2 + 1);
      for (let i = 0; i < levels; i += 1) parts[i] = '{"a":';
      parts[levels] = JSON.stringify(core);
      for (let i = 0; i < levels; i += 1) parts[levels + 1 + i] = '}';
      return parts.join('');
    };
    const assertSafe = (label: string, output: string) => {
      expect(output, label).toBe('[redacted]');
      for (const secret of secrets) expect(output, label).not.toContain(secret);
    };
    for (const levels of [7_000, 50_000]) {
      const deep = nest(levels);
      assertSafe(`redact ${levels}`, redactDiagnostic(deep));
      const gateLog = JSON.stringify({
        decision: 'refuse',
        path: redactDiagnostic(deep),
        url: redactDiagnostic(deep),
        reason: redactDiagnostic(deep),
      });
      for (const secret of secrets) expect(gateLog, `gate ${levels}`).not.toContain(secret);
      const dir = mkdtempSync(path.join(tmpdir(), 's2-deep-'));
      writeStop(dir, deep);
      const marker = stopFile(dir);
      expect(existsSync(marker)).toBe(true);
      const stopText = readFileSync(marker, 'utf8');
      expect(stopText).toContain('security [redacted]');
      for (const secret of secrets) expect(stopText, `stop ${levels}`).not.toContain(secret);
      writeTelemetry({
        runDir: dir,
        requestId: 'deep',
        status: 'failed',
        outcomeKind: 'execution_error',
        errorClass: deep,
        durationMs: 1,
        steps: 1,
        createdAt: '2026-12-11T00:00:00.000Z',
      });
      const report = readFileSync(path.join(dir, 'report.json'), 'utf8');
      for (const secret of secrets) expect(report, `report ${levels}`).not.toContain(secret);
      expect(report).toContain('[redacted]');
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('redacts secrets embedded in free-text values and stays bounded', () => {
    const secret = 's2-note-secret';
    const cases = [
      `{"note":"password=${secret}"}`,
      `{"note":"password = ${secret}"}`,
      `{"note":"Password:${secret}"}`,
      `{"note":"PASSWORD: \\"${secret}\\""}`,
      `{"note":"{\\"password\\":\\"${secret}\\"}"}`,
      `{"note":"see ?token=${secret}&x=1"}`,
      `{"note":"password=${secret} token=${secret}"}`,
      `{"items":[{"note":"api_key=${secret}"},{"note":"hello"}]}`,
      `{"items":[{"note":"client_secret=${secret} private_key=${secret}"}]}`,
    ];
    for (const sample of cases) {
      const scrubbed = redactDiagnostic(sample);
      expect(scrubbed, sample).not.toContain(secret);
      expect(scrubbed, sample).toContain('[redacted]');
    }
    const prose = redactDiagnostic(`{"note":"the password policy is public and sort_key=name"}`);
    expect(prose).toContain('the password policy is public');
    expect(prose).toContain('sort_key=name');
    const listed = redactDiagnostic(
      '{"items":[{"note":"keep-me"},{"note":"password=s2-note-secret"}]}',
    );
    expect(listed).toContain('keep-me');
    const bearer = redactDiagnostic('{"note":"use Bearer s2-note-secret today"}');
    expect(bearer).not.toContain('s2-note-secret');
    expect(bearer).toContain('Bearer [redacted]');
    expect(bearer).toContain('today');
    const prefixed = redactDiagnostic('{"note":"sk-testFixtureKey123 sb_secret_fixtureValue"}');
    expect(prefixed).not.toContain('testFixtureKey123');
    expect(prefixed).not.toContain('fixtureValue');
    const jwt = redactDiagnostic(
      '{"note":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N"}',
    );
    expect(jwt).not.toContain('eyJhbGci');
    expect(jwt).toContain('[redacted]');
    const pem = redactDiagnostic(
      '{"note":"-----BEGIN PRIVATE KEY-----\\nQUJDREVGR0hJSktMTU5PUA==\\n-----END PRIVATE KEY-----"}',
    );
    expect(pem).not.toContain('QUJDREVGR0hJSktMTU5PUA');
    expect(pem).toContain('BEGIN PRIVATE KEY');
    const started = Date.now();
    const noisy = `${'a'.repeat(80_000)} password=${'b'.repeat(80)} ${'a='.repeat(20_000)}`;
    const scanned = redactDiagnostic(noisy);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(scanned.startsWith('aaaa')).toBe(true);
    expect(scanned).not.toContain('b'.repeat(20));
    const hugeStarted = Date.now();
    const huge = `password=${secret}${'x'.repeat(300_000)}`;
    expect(redactDiagnostic(huge)).toBe('[redacted]');
    expect(Date.now() - hugeStarted).toBeLessThan(1_000);
    const dir = mkdtempSync(path.join(tmpdir(), 's2-embed-'));
    writeStop(dir, huge);
    const marker = readFileSync(stopFile(dir), 'utf8');
    expect(marker).toContain('security [redacted]');
    expect(marker).not.toContain(secret);
    rmSync(dir, { recursive: true, force: true });
  });

  it('masks a long value through its end, including commas and semicolons', () => {
    const tail = 'SEKRET';
    const quoted = `password="${'x'.repeat(5_000)}${tail}"`;
    const unquoted = `token=${'y'.repeat(6_000)}${tail}`;
    const query = `/p?token=${'z'.repeat(6_000)}${tail}`;
    expect(redactDiagnostic(quoted)).toBe('password="[redacted]"');
    expect(redactDiagnostic(unquoted)).toBe('token=[redacted]');
    expect(redactDiagnostic(query)).toBe('/p?token=[redacted]');
    expect(redactDiagnostic('password=ab,SEKRETi next')).toBe('password=[redacted] next');
    expect(redactDiagnostic('password=ab;SEKRETi next')).toBe('password=[redacted] next');
    for (const sample of [quoted, unquoted, query, 'password=ab,SEKRETi', 'password=ab;SEKRETi']) {
      expect(redactDiagnostic(sample), sample).not.toContain(tail);
    }
    const dir = mkdtempSync(path.join(tmpdir(), 's2-long-'));
    writeStop(dir, quoted);
    const marker = readFileSync(stopFile(dir), 'utf8');
    expect(marker).toContain('security password="[redacted]"');
    expect(marker).not.toContain(tail);
    expect(marker).not.toContain('x'.repeat(20));
    rmSync(dir, { recursive: true, force: true });
  });
});
