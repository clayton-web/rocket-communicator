import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ExecutionCapability, InstructionFolder, RouteDecision } from './policy';

/**
 * G1 instruction folders: Rental Services, Documents and Administration are logical
 * instruction collections for the one shared assistant, not agents. Each folder is a
 * markdown file of short excerpts; Rocket selects only the excerpts relevant to the
 * request so they fit inside the fixed 2,000-character ask objective.
 */

export interface InstructionExcerpt {
  readonly folder: InstructionFolder;
  readonly id: string;
  readonly keywords: readonly string[];
  readonly isDefault: boolean;
  readonly text: string;
}

export const FOLDER_FILES: Readonly<Record<InstructionFolder, string>> = {
  'rental-services': 'rental-services.md',
  documents: 'documents.md',
  administration: 'administration.md',
};

export const FOLDER_LABELS: Readonly<Record<InstructionFolder, string>> = {
  'rental-services': 'Rental Services',
  documents: 'Documents',
  administration: 'Administration',
};

/**
 * Source directory in tests and local dev; the app directory in a traced serverless bundle
 * (next.config.mjs includes lib/core/g1/instructions for Core routes). Bundle path UNVERIFIED.
 */
function instructionsDir(): string {
  const candidates = [
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'instructions'),
    path.join(process.cwd(), 'lib/core/g1/instructions'),
    path.join(process.cwd(), 'apps/web/lib/core/g1/instructions'),
  ];
  return candidates.find((dir) => existsSync(dir)) ?? (candidates[0] as string);
}

/** Parse one folder file. Comments are dropped; each "## id" starts an excerpt. */
export function parseFolder(folder: InstructionFolder, markdown: string): InstructionExcerpt[] {
  const body = markdown.replace(/<!--[\s\S]*?-->/g, '');
  const out: InstructionExcerpt[] = [];
  for (const chunk of body.split(/^## /m).slice(1)) {
    const lines = chunk.split('\n');
    const id = (lines.shift() ?? '').trim();
    let keywords: string[] = [];
    let isDefault = false;
    while (lines.length > 0 && /^(\s*$|keywords:|default:)/.test(lines[0] ?? '')) {
      const line = lines.shift() ?? '';
      if (line.trim() === '') continue;
      if (line.startsWith('keywords:')) {
        keywords = line
          .slice('keywords:'.length)
          .split(',')
          .map((k) => k.trim().toLowerCase())
          .filter(Boolean);
      } else {
        isDefault = /true/.test(line);
      }
    }
    const text = lines
      .join('\n')
      .trim()
      .replace(/\s*\n\s*/g, ' ');
    if (id && text) out.push({ folder, id, keywords, isDefault, text });
  }
  return out;
}

let cache: Map<InstructionFolder, InstructionExcerpt[]> | null = null;

export function loadFolder(folder: InstructionFolder): InstructionExcerpt[] {
  cache ??= new Map();
  const hit = cache.get(folder);
  if (hit) return hit;
  const parsed = parseFolder(
    folder,
    readFileSync(path.join(instructionsDir(), FOLDER_FILES[folder]), 'utf8'),
  );
  cache.set(folder, parsed);
  return parsed;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}

export function keywordHits(excerpt: InstructionExcerpt, message: string): number {
  return excerpt.keywords.filter((k) => new RegExp('\\b' + escapeRe(k) + '\\b', 'i').test(message))
    .length;
}

/** Excerpts that carry the method for each execution capability. */
export const CAPABILITY_EXCERPTS: Readonly<
  Partial<Record<ExecutionCapability, readonly string[]>>
> = {
  'web-research': ['comps'],
  'ad-draft': ['ad-format'],
  'photo-edit': ['photos'],
  'amenity-photo-search': ['photos'],
};

export function matchesKeywords(excerpt: InstructionExcerpt, message: string): boolean {
  return excerpt.keywords.some((k) => new RegExp('\\b' + escapeRe(k) + '\\b', 'i').test(message));
}

export const INSTRUCTION_BLOCK_INTRO =
  '\n\nRocket instructions for this answer (owner-approved folder excerpts):\n';

/** Excerpts that state limits rather than methods. */
export const POLICY_EXCERPTS: ReadonlySet<string> = new Set([
  'sources',
  'publishing',
  'signatures',
]);

/** Policy excerpts that must come first for a given route. */
function forcedFor(decision: RouteDecision): Array<[InstructionFolder, string]> {
  if (decision.route === 'core_explains') return [['rental-services', 'sources']];
  if (decision.route === 'approval_flow') return [['rental-services', 'publishing']];
  return [];
}

export interface SelectedInstructions {
  readonly block: string;
  readonly sections: readonly string[];
  readonly dropped: readonly string[];
}

/**
 * Pick excerpts in priority order (route policy, then keyword matches in file order, then a
 * folder default when nothing in that folder matched) while they fit in budget characters.
 */
export function selectInstructions(
  message: string,
  decision: RouteDecision,
  folders: readonly InstructionFolder[],
  budget: number,
): SelectedInstructions {
  const ordered: InstructionExcerpt[] = [];
  const seen = new Set<string>();
  const push = (e: InstructionExcerpt | undefined) => {
    if (!e) return;
    const key = e.folder + '/' + e.id;
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(e);
  };
  for (const [folder, id] of forcedFor(decision)) push(loadFolder(folder).find((e) => e.id === id));
  const all = new Set<InstructionFolder>(folders);
  if (decision.route !== 'assistant') all.add('rental-services');
  const matchedByFolder = [...all].map((folder) => {
    const excerpts = loadFolder(folder);
    return { excerpts, matched: excerpts.filter((e) => matchesKeywords(e, message)) };
  });
  // Policy limits (OTD-09, OTD-17, signing) outrank method excerpts when space is short.
  for (const { matched } of matchedByFolder)
    matched.filter((e) => POLICY_EXCERPTS.has(e.id)).forEach(push);
  // Then the excerpts for the capabilities this request needs.
  const caps = decision.route === 'assistant' ? decision.capabilities : [];
  for (const cap of caps) {
    for (const id of CAPABILITY_EXCERPTS[cap] ?? []) {
      for (const { excerpts } of matchedByFolder) push(excerpts.find((e) => e.id === id));
    }
  }
  // Then other matches, most keyword hits first, then a folder default.
  for (const { excerpts, matched } of matchedByFolder) {
    [...matched]
      .map((e, i) => ({ e, i, hits: keywordHits(e, message) }))
      .sort((x, y) => y.hits - x.hits || x.i - y.i)
      .forEach(({ e }) => push(e));
    if (matched.length === 0) push(excerpts.find((e) => e.isDefault));
  }
  let room = budget - INSTRUCTION_BLOCK_INTRO.length;
  const lines: string[] = [];
  const sections: string[] = [];
  const dropped: string[] = [];
  for (const e of ordered) {
    const line = '[' + FOLDER_LABELS[e.folder] + ' / ' + e.id + '] ' + e.text;
    const cost = line.length + (lines.length > 0 ? 1 : 0);
    if (cost > room) {
      dropped.push(e.folder + '/' + e.id);
      continue;
    }
    lines.push(line);
    sections.push(e.folder + '/' + e.id);
    room -= cost;
  }
  if (lines.length === 0) return { block: '', sections: [], dropped };
  return { block: INSTRUCTION_BLOCK_INTRO + lines.join('\n'), sections, dropped };
}
