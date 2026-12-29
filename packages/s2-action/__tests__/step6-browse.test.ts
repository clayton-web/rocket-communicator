import { describe, expect, it } from 'vitest';

import { classifyRequest } from '../src/classify-request.js';
import { assessStep6Browse, readConversationAuthorizedSourceHosts } from '../src/step6-browse.js';

describe('conversation page reads', () => {
  it('permits public HTTPS pages without a fixed public-host allowlist', () => {
    const samples = [
      'https://www.statcan.gc.ca/en',
      'https://www.cmhc-schl.gc.ca/professionals',
      'https://example.com/article',
    ];
    for (const url of samples) {
      expect(assessStep6Browse(url).ok, url).toBe(true);
    }
  });

  it('refuses previously prohibited domains, subdomains and alternate spelling', () => {
    for (const url of [
      'https://vancouver.craigslist.org/search/apa',
      'https://www.craigslist.ca/',
      'https://www.craigslist.com/',
      'https://bcres.paragonrels.com/',
      'https://www.ReAlToR.ca./map',
    ]) {
      expect(assessStep6Browse(url), url).toMatchObject({ ok: false, reason: 'prohibited' });
    }
    expect(assessStep6Browse('https://realtor.ca.example.com/').ok).toBe(true);
  });

  it('admits configured exact restricted hosts only, without changing the S2 gate', () => {
    const url = 'https://bcres.paragonrels.com/report';
    const configured = readConversationAuthorizedSourceHosts({
      CORE_CONVERSATION_AUTHORIZED_SOURCE_HOSTS: ' Bcres.Paragonrels.COM.,bcres.paragonrels.com ',
    });
    expect(configured).toEqual(['bcres.paragonrels.com']);
    expect(readConversationAuthorizedSourceHosts({})).toEqual([]);
    expect(assessStep6Browse(url, configured).ok).toBe(true);
    expect(assessStep6Browse('https://BCRES.paragonrels.com./report', configured).ok).toBe(true);
    for (const other of [
      'https://paragonrels.com/',
      'https://other.paragonrels.com/',
      'https://sub.bcres.paragonrels.com/',
      'https://auth.realtor.ca/',
      'https://vancouver.craigslist.org/',
      'https://bcres.paragonrels.com:8443/',
      'http://bcres.paragonrels.com/',
      'https://user:password@bcres.paragonrels.com/',
      'https://bcres.paragonrels.com/logout',
      'https://bcres.paragonrels.com/?access_token=secret',
    ]) {
      expect(assessStep6Browse(other, configured).ok, other).toBe(false);
    }
    expect(
      classifyRequest({ method: 'GET', url, initiator: 'navigation', approved: true }),
    ).toMatchObject({ effect: 'prohibited', forwardable: false });
    expect(
      classifyRequest({ method: 'POST', url, initiator: 'navigation' }, configured),
    ).toMatchObject({ effect: 'consequential', forwardable: false });
  });

  it('never allows the paired Messages app through generic browsing, even with a configured host', () => {
    const authorized = ['bcres.paragonrels.com', 'messages.google.com'];
    for (const host of ['messages.google.com', 'messages.google.com.', 'sub.messages.google.com']) {
      expect(assessStep6Browse('https://' + host + '/', authorized)).toMatchObject({
        ok: false,
        reason: 'prohibited',
        source: 'messages',
      });
    }
  });

  it('rejects the whole configuration if any entry is not an exact restricted host', () => {
    for (const invalid of [
      '*',
      '*.paragonrels.com',
      'https://bcres.paragonrels.com',
      'bcres.paragonrels.com:443',
      'bcres.paragonrels.com/path',
      'bcres.paragonrels.com..',
      'bcres..paragonrels.com',
      '127.0.0.1',
      'example.com',
      '',
    ]) {
      expect(
        readConversationAuthorizedSourceHosts({
          CORE_CONVERSATION_AUTHORIZED_SOURCE_HOSTS: 'bcres.paragonrels.com,' + invalid,
        }),
        invalid,
      ).toEqual([]);
    }
  });

  it('refuses a non-read-only URL, a credential URL, and a non-default port', () => {
    expect(assessStep6Browse('https://www.statcan.gc.ca/unsubscribe').ok).toBe(false);
    expect(assessStep6Browse('https://example.com/cb?access_token=secret').ok).toBe(false);
    expect(assessStep6Browse('https://www.statcan.gc.ca:8443/en').ok).toBe(false);
    expect(assessStep6Browse('ftp://example.com/file').ok).toBe(false);
    expect(assessStep6Browse('http://example.com/article').ok).toBe(false);
    expect(assessStep6Browse('https://8.8.8.8/').ok).toBe(false);
  });

  it('rejects a private or loopback address', () => {
    expect(assessStep6Browse('https://127.0.0.1/').ok).toBe(false);
    expect(assessStep6Browse('https://localhost/').ok).toBe(false);
    expect(assessStep6Browse('https://10.1.2.3/').ok).toBe(false);
    expect(assessStep6Browse('http://169.254.169.254/latest/meta-data').ok).toBe(false);
  });
});
