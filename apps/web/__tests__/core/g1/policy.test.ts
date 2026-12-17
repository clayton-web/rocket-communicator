import { describe, expect, it } from 'vitest';
import { deniedSourcesIn, routeTurn, stripDeniedLinks } from '@/lib/core/g1/policy';

// All data here is synthetic.

describe('routing and source policy', () => {
  it('sends professional work to the one assistant with the relevant folder', () => {
    expect(routeTurn('Find unfurnished rental comps for a synthetic 2 bed unit')).toEqual({
      route: 'assistant',
      folders: ['rental-services'],
      capabilities: ['web-research'],
      effort: 'standard',
    });
    expect(routeTurn('Write the ad from my template')).toMatchObject({
      route: 'assistant',
      folders: ['rental-services'],
      capabilities: ['ad-draft'],
    });
  });
  it('selects Documents and Administration folders from their own words', () => {
    expect(routeTurn('Where do I file the signed tenancy agreement?')).toMatchObject({
      folders: ['documents'],
    });
    expect(routeTurn('Prepare the monthly invoice')).toMatchObject({ folders: ['administration'] });
  });
  it('keeps ordinary conversation in the assistant without a folder', () => {
    expect(routeTurn('What did we agree yesterday?')).toEqual({
      route: 'assistant',
      folders: [],
      capabilities: ['conversation'],
      effort: 'standard',
    });
  });
  it('marks multi-capability or judgement tasks as deeper effort', () => {
    expect(routeTurn('Find comps and write the ad, then recommend a rent')).toMatchObject({
      effort: 'deeper',
    });
  });
  it('names no bot: there is no bot selection', () => {
    expect(routeTurn).toHaveLength(1);
    expect(JSON.stringify(routeTurn('research comps'))).not.toMatch(/bot/i);
  });
  it('never fetches restricted sources', () => {
    expect(routeTurn('Search craigslist for comps')).toEqual({
      route: 'core_explains',
      reason: 'restricted_source',
    });
    expect(
      routeTurn('Look up comps at https://www.rew.ca/x and https://vancouver.craigslist.org/abc'),
    ).toEqual({ route: 'core_explains', reason: 'restricted_source' });
    expect(
      deniedSourcesIn('see https://bcres.paragonrels.com/a and https://www.realtor.ca/b'),
    ).toEqual(['mls', 'paragon']);
  });
  it('sends consequential requests to the approval flow', () => {
    expect(routeTurn('Publish the ad now')).toEqual({
      route: 'approval_flow',
      reason: 'consequential',
    });
  });
  it('strips restricted links from results', () => {
    const r = stripDeniedLinks('A https://www.rew.ca/1 B https://vancouver.craigslist.org/2');
    expect(r.removed).toEqual(['craigslist']);
    expect(r.text).toContain('https://www.rew.ca/1');
    expect(r.text).not.toContain('craigslist.org');
  });
});
