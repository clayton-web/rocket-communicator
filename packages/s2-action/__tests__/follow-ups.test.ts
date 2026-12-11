import { createServer, type Server } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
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
import { addressProblem } from '../src/destinations.js';
import { decimalContentLength, requestBytesMatch, tryParseRequest } from '../src/http-message.js';
import { deliverToGate, handleBrowserRoute } from '../src/live-browser.js';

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
      'https://example.com/how-to-book',
      'https://example.com/best-practices',
      'https://example.com/form?postal_code=94107',
    ]) {
      expect(classifyRequest({ ...nav, url }).effect, url).toBe('read_only');
    }
    expect(isCredentialParam('postal_code')).toBe(false);
    expect(isCredentialParam('postal-code')).toBe(false);
    expect(redactDiagnostic('postal_code=94107')).toContain('94107');
    for (const url of [
      'https://example.com/book',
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
    for (const name of ['PHPSESSID', 'auth', 'csrf', 'nonce']) {
      expect(isCredentialParam(name), name).toBe(true);
      expect(
        classifyRequest({ ...nav, url: `https://example.com/cb?${name}=s2-secret` }).reason,
      ).toBe('token-url');
    }
    expect(isCredentialParam('author')).toBe(false);
    const secret = 's2-json-secret';
    const scrubbed = redactDiagnostic(
      `{"api_key":"${secret}","postal_code":"94107"}\napi_key: ${secret}\n`,
    );
    expect(scrubbed).not.toContain(secret);
    expect(scrubbed).toContain('94107');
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
    for (const bytes of [override, upgrade, duplicate, scientific]) {
      expect(requestBytesMatch(bytes, 'POST', 'https://example.com/news')).toBe(false);
      expect(tryParseRequest(bytes)).toBe('bad-framing');
    }
    expect(decimalContentLength('1e308')).toBeNull();
    expect(decimalContentLength('4')).toBe(4);
  });
});
