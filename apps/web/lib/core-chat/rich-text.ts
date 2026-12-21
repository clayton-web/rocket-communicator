/**
 * Reading of assistant answers into blocks the chat renders: paragraphs, headings, lists,
 * tables, code, image previews and document links. A port of the Android rc4 parser
 * (`core/conversation/RichText.kt`) so web and Android format the same answer the same way.
 * Anything it does not recognise stays plain text, so an answer is never lost, and the
 * output is plain data rendered as React elements (never HTML), so answer text cannot inject
 * markup.
 */

export type RichBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'list'; items: string[]; ordered: boolean }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'code'; text: string }
  | { type: 'image'; alt: string; url: string }
  | { type: 'document'; name: string; url: string };

export type InlineSpan =
  { type: 'text'; text: string; bold: boolean } | { type: 'link'; label: string; url: string };

const HEADING = /^(#{1,3})\s+(.+)$/;
const BULLET = /^\s*[-*•]\s+(.+)$/;
const ORDERED = /^\s*\d{1,3}[.)]\s+(.+)$/;
const IMAGE = /^!\[([^\]]*)]\((https?:\/\/[^\s)]+)\)$/;
const DOC_LINK = /^\[([^\]]+)]\((https?:\/\/[^\s)]+)\)$/;
const TABLE_SEPARATOR = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf']);

/** Long answers first show whole blocks up to about this many characters (rc4). */
export const LONG_ANSWER_CHARS = 1_500;

function countPipes(line: string): number {
  return line.split('|').length - 1;
}

function isTableRow(line: string): boolean {
  return line.startsWith('|') && countPipes(line) >= 2;
}

function startsTable(lines: string[], i: number): boolean {
  return (
    isTableRow(lines[i].trim()) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1].trim())
  );
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function normalise(row: string[], size: number): string[] {
  if (row.length === size) return row;
  if (row.length > size) return row.slice(0, size);
  return [...row, ...Array<string>(size - row.length).fill('')];
}

export function isDocumentUrl(url: string): boolean {
  const path = url.split('?')[0].split('#')[0];
  const last = path.substring(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  const ext = dot >= 0 ? last.substring(dot + 1).toLowerCase() : '';
  return DOCUMENT_EXTENSIONS.has(ext);
}

export function parseRichText(text: string): RichBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: RichBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
      paragraph = [];
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      flush();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        code.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'code', text: code.join('\n') });
    } else if (trimmed === '') {
      flush();
    } else if (HEADING.test(trimmed)) {
      flush();
      const m = HEADING.exec(trimmed)!;
      blocks.push({ type: 'heading', level: m[1].length, text: m[2].trim() });
    } else if (IMAGE.test(trimmed)) {
      flush();
      const m = IMAGE.exec(trimmed)!;
      blocks.push({ type: 'image', alt: m[1].trim(), url: m[2] });
    } else if (DOC_LINK.test(trimmed) && isDocumentUrl(DOC_LINK.exec(trimmed)![2])) {
      flush();
      const m = DOC_LINK.exec(trimmed)!;
      blocks.push({ type: 'document', name: m[1].trim(), url: m[2] });
    } else if (startsTable(lines, i)) {
      flush();
      const header = cells(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i].trim())) {
        rows.push(normalise(cells(lines[i].trim()), header.length));
        i += 1;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    } else if (BULLET.test(line) || ORDERED.test(line)) {
      flush();
      const ordered = ORDERED.test(line);
      const pattern = ordered ? ORDERED : BULLET;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i])) {
        items.push(pattern.exec(lines[i])![1].trim());
        i += 1;
      }
      blocks.push({ type: 'list', items, ordered });
      continue;
    } else {
      paragraph.push(line.replace(/\s+$/, ''));
    }
    i += 1;
  }
  flush();
  return blocks;
}

const INLINE =
  /\*\*(.+?)\*\*|\[([^\]]+)]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

/** Bold, markdown links and bare http(s) links. Other schemes stay plain text. */
export function parseInline(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) spans.push({ type: 'text', text: text.slice(last, start), bold: false });
    if (m[1] !== undefined) spans.push({ type: 'text', text: m[1], bold: true });
    else if (m[2] !== undefined) spans.push({ type: 'link', label: m[2], url: m[3] });
    else spans.push({ type: 'link', label: m[4], url: m[4] });
    last = start + m[0].length;
  }
  if (last < text.length) spans.push({ type: 'text', text: text.slice(last), bold: false });
  return spans;
}

export function blockLength(block: RichBlock): number {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'code':
      return block.text.length;
    case 'list':
      return block.items.reduce((n, item) => n + item.length, 0);
    case 'table':
      return [...block.header, ...block.rows.flat()].reduce((n, c) => n + c.length, 0);
    case 'image':
      return block.alt.length;
    case 'document':
      return block.name.length;
  }
}

/** The first blocks whose text adds up to about `limit` characters, always at least one. */
export function leadingBlocks(blocks: RichBlock[], limit: number): RichBlock[] {
  const out: RichBlock[] = [];
  let used = 0;
  for (const block of blocks) {
    const size = blockLength(block);
    if (out.length > 0 && used + size > limit) break;
    out.push(block);
    used += size;
    if (used >= limit) break;
  }
  return out;
}
