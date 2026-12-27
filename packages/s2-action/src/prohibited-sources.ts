/**
 * Sources denied on the confined S2 guest gate, with no approval path.
 * Conversation page reads and the isolated RS01 browser do not use this list:
 * those paths keep SSRF, credential, and access-control checks, and they do
 * not bypass a login or a site's access controls.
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
