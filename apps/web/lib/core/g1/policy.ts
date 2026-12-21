/**
 * G1 assistant policy (local prototype, synthetic data only).
 *
 * Source policy mirrors packages/s2-action/src/prohibited-sources.ts (OTD-09):
 * Craigslist, Paragon and MLS/realtor.ca are denied with no approval path.
 * Facebook is denied by the owner's standing comps rule (no Facebook Marketplace).
 * Restricted-source requests are redirected with the OTD-09 excerpt; links in text can be checked here.
 */

export interface DeniedSource {
  readonly id: 'craigslist' | 'paragon' | 'mls' | 'facebook';
  readonly suffixes: readonly string[];
}

export const RELAY_DENIED_SOURCES: readonly DeniedSource[] = [
  { id: 'craigslist', suffixes: ['craigslist.org', 'craigslist.ca', 'craigslist.com'] },
  { id: 'paragon', suffixes: ['paragonrels.com'] },
  { id: 'mls', suffixes: ['realtor.ca'] },
  { id: 'facebook', suffixes: ['facebook.com', 'fb.com', 'fb.me'] },
];

function hostDenied(host: string): DeniedSource | null {
  const h = host.toLowerCase().replace(/\.+$/, '');
  for (const source of RELAY_DENIED_SOURCES) {
    if (source.suffixes.some((s) => h === s || h.endsWith('.' + s))) return source;
  }
  return null;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;

/** Denied source ids referenced by any URL in the text. Empty when the text is clean. */
export function deniedSourcesIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.match(URL_RE) ?? []) {
    try {
      const denied = hostDenied(new URL(match).hostname);
      if (denied) found.add(denied.id);
    } catch {
      // Not a parseable URL; ignore.
    }
  }
  return [...found].sort();
}

/** Remove links to denied sources from text that will be shown to the owner. */
export function stripDeniedLinks(text: string): { text: string; removed: string[] } {
  const removed = new Set<string>();
  const out = text.replace(URL_RE, (url) => {
    try {
      const denied = hostDenied(new URL(url).hostname);
      if (denied) {
        removed.add(denied.id);
        return '[link removed: restricted source]';
      }
    } catch {
      // keep
    }
    return url;
  });
  return { text: out, removed: [...removed].sort() };
}

/**
 * G1 baseline (owner clarification, Dec 15, 7:49 PM PT): one shared assistant.
 * Professional areas are logical instruction folders, not separate agents or bots.
 * Individually configured Grok Bots are not an architectural dependency.
 */
export type InstructionFolder = 'rental-services' | 'documents' | 'administration';

export interface FolderDefinition {
  readonly id: InstructionFolder;
  readonly label: string;
  /** Words that make this folder relevant. Deterministic; no model call. */
  readonly keywords: RegExp;
}

export const INSTRUCTION_FOLDERS: readonly FolderDefinition[] = [
  {
    id: 'rental-services',
    label: 'Rental Services',
    keywords:
      /\b(rent|rental|rentals|comps?|comparables?|market comparison|listing|ad|ads|advert\w*|photos?|amenit(y|ies)|common[- ]area|tenant|lease|showing|unit|suite|bedroom|condo)\b/i,
  },
  {
    id: 'documents',
    label: 'Documents',
    keywords:
      /\b(agreement|addendum|rtb|form k|tenancy|signature|sign|document|documents|notice)\b/i,
  },
  {
    id: 'administration',
    label: 'Administration',
    keywords:
      /\b(invoice|inquiry|inquiries|showing request|statement|accounting|admin\w*|schedule|reminder|follow[- ]up|email)\b/i,
  },
];

export type ExecutionCapability =
  'conversation' | 'web-research' | 'photo-edit' | 'ad-draft' | 'amenity-photo-search';

export type RouteDecision =
  | {
      readonly route: 'assistant';
      readonly folders: readonly InstructionFolder[];
      readonly capabilities: readonly ExecutionCapability[];
      readonly effort: 'standard' | 'deeper';
    }
  | { readonly route: 'core_explains'; readonly reason: 'restricted_source' }
  | { readonly route: 'approval_flow'; readonly reason: 'consequential' };

const CAPABILITY_WORDS: readonly [ExecutionCapability, RegExp][] = [
  [
    'photo-edit',
    /\b(edit (the |these |my )?photos?|photo edits?|brighten|straighten|crop|adjust brightness)\b/i,
  ],
  ['amenity-photo-search', /\b(amenit(y|ies)|common[- ]area|building photos)\b/i],
  ['ad-draft', /\b(write (the |an |my )?ad|draft (the |an )?ad|advertisement|listing copy)\b/i],
  [
    'web-research',
    /\b(comps?|comparables?|market comparison|research|look up|find (recent|current))\b/i,
  ],
];
const DEEPER_WORDS =
  /\b(compare|recommend|should i|strategy|negotiate|why|analyse|analyze|detailed)\b/i;
// Conservative: any send/post/sign-type verb keeps the turn out of the relay (Core answers read-only).
const CONSEQUENTIAL_WORDS =
  /\b(publish|post|send|submit|pay|delete|e-?transfer|sign (it|the|this))\b/i;

/** Folders whose instructions are relevant to this message. May be empty (general conversation). */
export function selectFolders(message: string): InstructionFolder[] {
  return INSTRUCTION_FOLDERS.filter((f) => f.keywords.test(message)).map((f) => f.id);
}

/**
 * Per request: pick instruction folders and execution capabilities for the one shared assistant.
 * Restricted sources are never fetched; Core explains the permitted route. Consequential verbs go
 * to the existing approval flow. Harder tasks are marked 'deeper' (more context or reasoning).
 */
export function routeTurn(message: string): RouteDecision {
  // Conservative: any mention of a restricted source keeps the turn in Core, which explains the limit.
  if (deniedSourcesIn(message).length > 0 || /\b(craigslist|paragon|mls)\b/i.test(message)) {
    return { route: 'core_explains', reason: 'restricted_source' };
  }
  if (CONSEQUENTIAL_WORDS.test(message)) return { route: 'approval_flow', reason: 'consequential' };
  const capabilities = CAPABILITY_WORDS.filter(([, re]) => re.test(message)).map(([c]) => c);
  return {
    route: 'assistant',
    folders: selectFolders(message),
    capabilities: capabilities.length > 0 ? capabilities : ['conversation'],
    effort: DEEPER_WORDS.test(message) || capabilities.length > 1 ? 'deeper' : 'standard',
  };
}
