import { parse, type DefaultTreeAdapterMap } from 'parse5';

/**
 * Readable page text for conversation v2 page reads (Director ruling, Dec 16 2026,
 * correction 3).
 *
 * The legacy Step 6 path keeps passing the first 4,000 characters of the raw response.
 * For v2, the page is read further, parsed with parse5 (the HTML parser already in this
 * repository through jsdom, now a direct dependency of the worker), and reduced to
 * readable text: scripts, styles, head metadata, navigation, headers, footers, asides,
 * forms and hidden elements are dropped, and the main content is used when the page marks
 * it (`<main>` or role="main"). When the text is longer than the budget, the passages most
 * relevant to the owner's question are kept, in page order, instead of an arbitrary prefix.
 *
 * This is content extraction only: no crawling, no search, no new research engine.
 */

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

/** Readable characters passed to the synthesis call. */
export const PAGE_TEXT_BUDGET_CHARS = 12_000;
/** Raw response characters read before parsing (the gov.bc.ca page was 258,665). */
export const PAGE_HTML_MAX_CHARS = 2_000_000;
/** Below this, a page is treated as having no readable content. */
export const PAGE_TEXT_MIN_CHARS = 40;

const DROP = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'head',
  'template',
  'iframe',
  'object',
  'embed',
  'canvas',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'button',
  'select',
  'dialog',
]);
const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'search']);
const BLOCK = new Set([
  'address',
  'article',
  'blockquote',
  'br',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tr',
  'ul',
]);

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function attr(node: Element, name: string): string | undefined {
  return node.attrs.find((item) => item.name === name)?.value;
}

function hidden(node: Element): boolean {
  if (attr(node, 'hidden') !== undefined) return true;
  if (attr(node, 'aria-hidden') === 'true') return true;
  return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attr(node, 'style') ?? '');
}

function dropped(node: Element): boolean {
  if (DROP.has(node.tagName) || hidden(node)) return true;
  return CHROME_ROLES.has((attr(node, 'role') ?? '').toLowerCase());
}

function isMain(node: Element): boolean {
  return node.tagName === 'main' || (attr(node, 'role') ?? '').toLowerCase() === 'main';
}

function findMain(node: Node): Element | null {
  if (isElement(node)) {
    if (dropped(node)) return null;
    if (isMain(node)) return node;
  }
  if ('childNodes' in node) {
    for (const child of node.childNodes) {
      const found = findMain(child);
      if (found) return found;
    }
  }
  return null;
}

interface Lines {
  readonly out: string[];
  current: string;
}

function flush(lines: Lines): void {
  const text = lines.current.replace(/\s+/g, ' ').trim();
  if (text.length > 0 && text !== '-' && text !== '|') lines.out.push(text);
  lines.current = '';
}

function collect(node: Node, lines: Lines): void {
  if (node.nodeName === '#text') {
    lines.current += (node as DefaultTreeAdapterMap['textNode']).value.replace(/\s+/g, ' ');
    return;
  }
  if (isElement(node)) {
    if (dropped(node)) return;
    const block = BLOCK.has(node.tagName);
    if (block) flush(lines);
    if (node.tagName === 'li') lines.current += '- ';
    if (node.tagName === 'td' || node.tagName === 'th') {
      if (lines.current.trim().length > 0) lines.current += ' | ';
    }
    for (const child of node.childNodes) collect(child, lines);
    if (node.tagName === 'td' || node.tagName === 'th') lines.current += ' ';
    if (block) flush(lines);
    return;
  }
  if ('childNodes' in node) {
    for (const child of node.childNodes) collect(child, lines);
  }
}

/** True when the response looks like HTML rather than plain text or JSON. */
export function looksLikeHtml(raw: string): boolean {
  return /<\s*(!doctype\s+html|html|body|head|div|p|main|article|section|table|h[1-6])\b/i.test(
    raw.slice(0, 4_000),
  );
}

/** Readable text of an HTML page: main content when marked, chrome removed, one line per block. */
export function htmlToReadableText(html: string): string {
  const document = parse(html);
  const main = findMain(document);
  const lines: Lines = { out: [], current: '' };
  collect(main ?? document, lines);
  flush(lines);
  // Adjacent duplicates (e.g. repeated link labels) add nothing.
  const deduped = lines.out.filter((line, index, all) => index === 0 || line !== all[index - 1]);
  return deduped.join('\n');
}

/** Readable text of any page response. Non-HTML bodies are whitespace-normalized only. */
export function pageReadableText(raw: string): string {
  if (looksLikeHtml(raw)) return htmlToReadableText(raw);
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

const STOP_WORDS = new Set(
  (
    'a an and are as at be but by can could did do does for from had has have how i if in into is it its ' +
    'me my of on or our should so than that the their them then there these they this to was we were what ' +
    'when where which who why will with would you your about any some much many please tell'
  ).split(' '),
);

function terms(question: string): string[] {
  const found = question.toLowerCase().match(/[a-z0-9][a-z0-9.%'-]*/g) ?? [];
  const out = new Set<string>();
  for (const raw of found) {
    const term = raw.replace(/^[.'-]+|[.'-]+$/g, '');
    if (term.length < 2 || STOP_WORDS.has(term)) continue;
    out.add(term);
    // Crude stemming so "increases" matches "increase".
    if (term.length > 4 && term.endsWith('s')) out.add(term.slice(0, -1));
  }
  return [...out];
}

interface Passage {
  readonly index: number;
  readonly text: string;
  score: number;
}

/** Group lines into passages of roughly 200-700 characters, keeping headings with what follows. */
function passagesOf(lines: readonly string[]): Passage[] {
  const passages: Passage[] = [];
  let buffer: string[] = [];
  let size = 0;
  const push = () => {
    if (buffer.length > 0) {
      passages.push({ index: passages.length, text: buffer.join('\n'), score: 0 });
    }
    buffer = [];
    size = 0;
  };
  for (const line of lines) {
    const heading = line.length <= 90 && !/[.:;!?]$/.test(line);
    if (size >= 200 && (heading || size + line.length > 700)) push();
    // Very long single lines are split on sentence boundaries.
    if (line.length > 700) {
      push();
      for (const piece of line.match(/[\s\S]{1,700}(?:\s|$)/g) ?? [line]) {
        buffer.push(piece.trim());
        size += piece.length;
        push();
      }
      continue;
    }
    buffer.push(line);
    size += line.length + 1;
  }
  push();
  return passages;
}

export interface SelectedPageText {
  readonly text: string;
  /** True when the readable text was longer than the budget and passages were selected. */
  readonly excerpted: boolean;
  readonly readableChars: number;
}

/**
 * Fit readable page text into the budget. Short pages pass whole. Longer pages keep the
 * passages most relevant to the question (distinct question terms matched, rarer terms
 * weighted higher), plus the passage after each hit and the opening passage for context,
 * in page order, separated by "[…]".
 */
export function selectRelevantText(
  readable: string,
  question: string,
  budget: number = PAGE_TEXT_BUDGET_CHARS,
): SelectedPageText {
  const readableChars = readable.length;
  if (readableChars <= budget) return { text: readable, excerpted: false, readableChars };
  const passages = passagesOf(readable.split('\n'));
  const query = terms(question);
  const lower = passages.map((passage) => passage.text.toLowerCase());
  const frequency = new Map<string, number>();
  for (const term of query) {
    frequency.set(term, lower.filter((text) => text.includes(term)).length);
  }
  for (const passage of passages) {
    const text = lower[passage.index]!;
    let score = 0;
    for (const term of query) {
      const df = frequency.get(term) ?? 0;
      if (df > 0 && text.includes(term)) score += Math.log(1 + passages.length / df);
    }
    // Figures are usually what a research question wants.
    if (score > 0 && /\d/.test(text)) score += 0.5;
    passage.score = score;
  }
  const chosen = new Set<number>();
  let used = 0;
  const take = (index: number): boolean => {
    if (index < 0 || index >= passages.length || chosen.has(index)) return true;
    const cost = passages[index]!.text.length + 6;
    if (used + cost > budget) return false;
    chosen.add(index);
    used += cost;
    return true;
  };
  take(0);
  const ranked = passages
    .filter((passage) => passage.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  for (const passage of ranked) {
    if (!take(passage.index)) continue;
    take(passage.index + 1);
  }
  // Fill any remaining budget with passages in page order.
  for (const passage of passages) {
    if (used >= budget) break;
    take(passage.index);
  }
  const order = [...chosen].sort((a, b) => a - b);
  const parts: string[] = [];
  let previous = -1;
  for (const index of order) {
    if (previous >= 0 && index !== previous + 1) parts.push('[…]');
    parts.push(passages[index]!.text);
    previous = index;
  }
  if (previous < passages.length - 1) parts.push('[…]');
  return { text: parts.join('\n'), excerpted: true, readableChars };
}
