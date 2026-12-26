import { describe, expect, it } from 'vitest';

import { assessStep6Browse } from '../src/step6-browse.js';

describe('conversation page reads', () => {
  it('permits public http and https pages, including former rental-source hosts', () => {
    const samples = [
      'https://www.statcan.gc.ca/en',
      'https://www.cmhc-schl.gc.ca/professionals',
      'https://example.com/article',
      'http://example.com/article',
      'https://vancouver.craigslist.org/search/apa',
      'https://www.paragonrels.com/ParagonLS',
      'https://www.realtor.ca/map',
    ];
    for (const url of samples) {
      expect(assessStep6Browse(url).ok, url).toBe(true);
    }
  });

  it('refuses a non-read-only URL, a credential URL, and a non-default port', () => {
    expect(assessStep6Browse('https://www.statcan.gc.ca/unsubscribe').ok).toBe(false);
    expect(assessStep6Browse('https://example.com/cb?access_token=secret').ok).toBe(false);
    expect(assessStep6Browse('https://www.statcan.gc.ca:8443/en').ok).toBe(false);
    expect(assessStep6Browse('ftp://example.com/file').ok).toBe(false);
  });

  it('rejects a private or loopback address', () => {
    expect(assessStep6Browse('https://127.0.0.1/').ok).toBe(false);
    expect(assessStep6Browse('https://localhost/').ok).toBe(false);
    expect(assessStep6Browse('https://10.1.2.3/').ok).toBe(false);
    expect(assessStep6Browse('http://169.254.169.254/latest/meta-data').ok).toBe(false);
  });
});
