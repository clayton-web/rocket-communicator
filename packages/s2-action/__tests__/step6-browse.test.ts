import { describe, expect, it } from 'vitest';

import { prohibitedSource } from '../src/prohibited-sources.js';
import { assessStep6Browse, STEP6_BROWSE_TARGETS } from '../src/step6-browse.js';

describe('Step 6 browse targets', () => {
  it('permits the six primary hosts and the weather fallback through the site-policy check', () => {
    const samples = [
      'https://www.statcan.gc.ca/en',
      'https://www.cmhc-schl.gc.ca/professionals',
      'https://www2.gov.bc.ca/gov/content/home',
      'https://www.coquitlam.ca/city-services',
      'https://www.theweathernetwork.com/ca/weather/british-columbia/coquitlam',
      'https://en.wikipedia.org/wiki/Coquitlam',
      'https://weather.gc.ca/city/pages/bc-74_metric_e.html',
    ];
    for (const url of samples) {
      expect(assessStep6Browse(url).ok, url).toBe(true);
    }
    const primary = STEP6_BROWSE_TARGETS.filter((target) => target.id !== 'weather-fallback');
    expect(primary).toHaveLength(6);
  });

  it('denies craigslist, Paragon, and REALTOR.ca before the allowlist', () => {
    for (const url of [
      'https://vancouver.craigslist.org/search/apa',
      'https://www.paragonrels.com/ParagonLS',
      'https://www.realtor.ca/map',
    ]) {
      const decision = assessStep6Browse(url);
      expect(decision.ok, url).toBe(false);
      if (!decision.ok) expect(decision.reason).toBe('prohibited');
      expect(prohibitedSource(new URL(url).hostname)).not.toBeNull();
    }
  });

  it('refuses a host outside the targets and a non-read-only URL', () => {
    expect(assessStep6Browse('https://example.com/article')).toEqual({
      ok: false,
      reason: 'not-permitted',
    });
    expect(assessStep6Browse('http://www.statcan.gc.ca/').ok).toBe(false);
    expect(assessStep6Browse('https://www.statcan.gc.ca/unsubscribe').ok).toBe(false);
  });

  it('rejects a non-default port and a private or loopback address', () => {
    expect(assessStep6Browse('https://www.statcan.gc.ca:8443/en').ok).toBe(false);
    expect(assessStep6Browse('https://127.0.0.1/').ok).toBe(false);
    expect(assessStep6Browse('https://localhost/').ok).toBe(false);
    expect(assessStep6Browse('https://10.1.2.3/').ok).toBe(false);
  });
});
