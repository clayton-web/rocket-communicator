/**
 * Sources denied outright, with no approval path.
 * MLS and Paragon are excluded by the Steps 5–7 authorization.
 * OTD-09 excludes Craigslist and MLS scraping (OPEN_TECHNICAL_DECISIONS.md,
 * WORKFLOW_KNOWLEDGE.md: Paragon through REALTOR.ca; craigslist.org terms).
 * The gate writer should import this list from `@aicaa/s2-action/classify`
 * instead of copying it.
 */
export interface ProhibitedSource {
  readonly id: 'mls' | 'paragon' | 'craigslist';
  readonly suffixes: readonly string[];
}

export const PROHIBITED_SOURCES: readonly ProhibitedSource[] = [
  {
    id: 'craigslist',
    suffixes: ['craigslist.org', 'craigslist.ca', 'craigslist.com'],
  },
  {
    id: 'paragon',
    suffixes: ['paragonrels.com'],
  },
  {
    id: 'mls',
    suffixes: ['realtor.ca'],
  },
];

export function prohibitedSource(host: string): ProhibitedSource | null {
  const normalized = host
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/^\[|\]$/g, '');
  for (const source of PROHIBITED_SOURCES) {
    for (const suffix of source.suffixes) {
      if (normalized === suffix || normalized.endsWith(`.${suffix}`)) return source;
    }
  }
  return null;
}
