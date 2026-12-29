import { describe, expect, it } from 'vitest';
import { classifyRequest, isCredentialParam, redactDiagnostic } from '../src/classify-request.js';
import { prohibitedSource } from '../src/prohibited-sources.js';
import { addressProblem } from '../src/destinations.js';
import {
  ConversationDestinationRefused,
  resolveConversationDestination,
} from '../src/conversation-egress.js';

const nav = { method: 'GET' as const, initiator: 'navigation' as const };

describe('egress follow-ups', () => {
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
    await expect(
      resolveConversationDestination('https://pinned.example/', async () => [
        '::ffff:169.254.169.254',
      ]),
    ).rejects.toBeInstanceOf(ConversationDestinationRefused);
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

  it('refuses unknown initiators and strips trailing dots', () => {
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
  });

  it('replaces an over-nested diagnostic', () => {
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
  });
});
