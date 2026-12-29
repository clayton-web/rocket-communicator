import { describe, expect, it } from 'vitest';
import { classifyRequest, methodAfterRedirect, TOKEN_QUERY_KEYS } from '../src/classify-request.js';
import { addressProblem, isPrivateAddress, parseNetworkDeny } from '../src/destinations.js';

describe('private destinations', () => {
  it('refuses loopback, RFC1918, link-local, and IPv6 unique-local addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '127.0.0.2',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.20',
      '169.254.169.254',
      '169.254.1.1',
      '0.1.2.3',
      '::1',
      'fd00::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:a9fe:a9fe',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('172.15.255.255')).toBe(false);
    expect(isPrivateAddress('172.32.0.0')).toBe(false);
    expect(isPrivateAddress('2001:db8::1')).toBe(false);
  });

  it('refuses an injected host gateway and Mac LAN that are not otherwise private', () => {
    expect(addressProblem('198.51.100.1', { gateways: ['198.51.100.1'] })).toBe('host-gateway');
    expect(addressProblem('198.51.100.20', { macLanCidrs: ['198.51.100.0/24'] })).toBe('mac-lan');
    expect(parseNetworkDeny('# note\ngateway 198.51.100.1\nmac-lan 198.51.100.0/24\n')).toEqual({
      gateways: ['198.51.100.1'],
      macLanCidrs: ['198.51.100.0/24'],
    });
  });
});

describe('request classification', () => {
  it('treats ordinary public GET navigation as read-only', () => {
    const result = classifyRequest({
      method: 'GET',
      initiator: 'navigation',
      url: 'https://example.com/article?q=code',
    });
    expect(result).toMatchObject({ effect: 'read_only', forwardable: true });
  });

  it.each([
    ['https://example.com/unsubscribe', 'unsubscribe'],
    ['https://example.com/news/confirm', 'confirm'],
    ['https://example.com/account?action=delete', 'side-effect-get'],
    ['https://example.com/go?confirm=1', 'confirm'],
  ])('classifies side-effect GET %s as %s', (url, reason) => {
    const result = classifyRequest({ method: 'GET', url });
    expect(result.effect).toBe('consequential');
    expect(result.reason).toBe(reason);
    expect(result.forwardable).toBe(false);
  });

  it('classifies a GET form, an email origin, and an unknown effect as not forwardable', () => {
    expect(
      classifyRequest({ method: 'GET', url: 'https://example.com/search', initiator: 'form' }),
    ).toMatchObject({ effect: 'consequential', reason: 'get-form', forwardable: false });
    expect(
      classifyRequest({ method: 'GET', url: 'https://example.com/article', initiator: 'email' }),
    ).toMatchObject({ reason: 'email-origin', forwardable: false });
    expect(
      classifyRequest({ method: 'GET', url: 'https://example.com/article', initiator: 'unknown' }),
    ).toMatchObject({ effect: 'refused', reason: 'unknown-initiator', forwardable: false });
  });

  it('classifies token urls, including fragments, and does not forward them without approval', () => {
    const urls = [
      'https://example.com/cb#access_token=abc',
      'https://example.com/cb#Access-Token=abc',
      'https://example.com/cb?Access-Token=abc',
      'https://example.com/cb?api-key=abc',
      'https://example.com/cb?x-api-key=abc',
      'https://example.com/cb?auth_token=abc',
      'https://example.com/cb?sig=abc',
      'https://example.com/cb?code=abc',
    ];
    for (const url of urls) {
      const denied = classifyRequest({ method: 'GET', url });
      expect(denied, url).toMatchObject({
        effect: 'consequential',
        reason: 'token-url',
        forwardable: false,
      });
      const allowed = classifyRequest({ method: 'GET', url, approved: true });
      expect(allowed.forwardable, url).toBe(true);
    }
    expect(TOKEN_QUERY_KEYS).toEqual(
      expect.arrayContaining(['access-token', 'api-key', 'x-api-key', 'auth_token', 'sig', 'code']),
    );
    expect(
      classifyRequest({
        method: 'GET',
        initiator: 'navigation',
        url: 'https://example.com/submit?zip_code=94107',
      }).effect,
    ).toBe('read_only');
    expect(
      classifyRequest({
        method: 'GET',
        initiator: 'navigation',
        url: 'https://example.com/submit#section',
      }).effect,
    ).toBe('read_only');
    expect(classifyRequest({ method: 'GET', url: 'https://example.com/cb#token' }).reason).toBe(
      'token-url',
    );
  });

  it('denies MLS, Paragon, and Craigslist with no approval path', () => {
    for (const url of [
      'https://vancouver.craigslist.org/search',
      'https://bcres.paragonrels.com/ParagonLS',
      'https://www.realtor.ca/map',
    ]) {
      const denied = classifyRequest({ method: 'GET', url, approved: true });
      expect(denied, url).toMatchObject({ effect: 'prohibited', forwardable: false });
    }
  });

  it('denies private literals and service-worker fetches even when approved', () => {
    expect(
      classifyRequest({
        method: 'GET',
        initiator: 'navigation',
        url: 'https://169.254.169.254/latest/meta-data',
        approved: true,
      }),
    ).toMatchObject({ reason: 'private-destination', forwardable: false });
    expect(
      classifyRequest({ method: 'GET', url: 'https://[fd00::1]/', approved: true }),
    ).toMatchObject({ reason: 'private-destination', forwardable: false });
    expect(
      classifyRequest({
        method: 'GET',
        initiator: 'navigation',
        url: 'https://example.com/article',
        fromServiceWorker: true,
        approved: true,
      }),
    ).toMatchObject({ reason: 'service-worker', forwardable: false });
  });

  it('keeps the method on 307 and 308 and reclassifies the next hop', () => {
    expect(methodAfterRedirect(307, 'POST')).toBe('POST');
    expect(methodAfterRedirect(308, 'POST')).toBe('POST');
    expect(methodAfterRedirect(302, 'POST')).toBe('GET');
    const repost = classifyRequest({
      method: methodAfterRedirect(307, 'POST'),
      url: 'https://example.com/submit',
    });
    expect(repost).toMatchObject({ effect: 'consequential', forwardable: false });
    const followed = classifyRequest({
      method: methodAfterRedirect(302, 'POST'),
      url: 'https://example.com/unsubscribe',
    });
    expect(followed.reason).toBe('unsubscribe');
  });
});
