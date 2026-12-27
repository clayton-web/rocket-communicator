import { describe, expect, it } from 'vitest';
import { loadFolder, parseFolder, selectInstructions } from '@/lib/core/g1/folders';
import { routeTurn } from '@/lib/core/g1/policy';

// All data here is synthetic.

describe('instruction folders', () => {
  it('loads the three folders with sales and rental source guidance and OTD-17', () => {
    const rental = loadFolder('rental-services');
    expect(rental.map((e) => e.id)).toEqual([
      'sources',
      'comps',
      'pricing',
      'ad-format',
      'publishing',
      'photos',
      'workflow',
    ]);
    expect(rental.find((e) => e.id === 'sources')?.text).toContain('Craigslist');
    expect(rental.find((e) => e.id === 'sources')?.text).toContain(
      'Sales CMAs: use authorized signed-in Paragon first',
    );
    expect(rental.find((e) => e.id === 'sources')?.text).toContain(
      'Public sources supplement Paragon',
    );
    expect(rental.find((e) => e.id === 'publishing')?.text).toContain('OTD-17');
    expect(loadFolder('documents').length).toBeGreaterThan(0);
    expect(loadFolder('administration').length).toBeGreaterThan(0);
  });
  it('keeps every excerpt short enough to fit the budget on its own', () => {
    for (const folder of ['rental-services', 'documents', 'administration'] as const) {
      for (const e of loadFolder(folder)) {
        expect(e.text.length).toBeLessThan(4_000);
      }
    }
  });
  it('parses keywords and defaults and drops comments', () => {
    const parsed = parseFolder(
      'documents',
      '<!-- c -->\n## a\nkeywords: X, y z\ndefault: true\n\nline one\nline two\n',
    );
    expect(parsed).toEqual([
      {
        folder: 'documents',
        id: 'a',
        keywords: ['x', 'y z'],
        isDefault: true,
        text: 'line one line two',
      },
    ]);
  });
  it('selects only matching excerpts and records what did not fit', () => {
    const decision = routeTurn('Find unfurnished rental comps for a synthetic 2 bed unit');
    const sel = selectInstructions(
      'Find unfurnished rental comps for a synthetic 2 bed unit',
      decision,
      ['rental-services'],
      900,
    );
    expect(sel.sections).toEqual(['rental-services/sources', 'rental-services/comps']);
    const tiny = selectInstructions('Find rental comps', decision, ['rental-services'], 200);
    expect(tiny.block.length).toBeLessThanOrEqual(200);
    expect(tiny.dropped.length).toBeGreaterThan(0);
  });
});
