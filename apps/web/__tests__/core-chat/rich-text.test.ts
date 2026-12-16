import { describe, expect, it } from 'vitest';
import {
  LONG_ANSWER_CHARS,
  leadingBlocks,
  parseInline,
  parseRichText,
} from '@/lib/core-chat/rich-text';

describe('rich text (same reading as Android rc4)', () => {
  it('reads paragraphs, headings and lists', () => {
    const blocks = parseRichText(
      '# Draft ad\n\nA **warm** two-bedroom.\nSecond line.\n\n- balcony\n- parking\n\n1. one\n2) two',
    );
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'Draft ad' },
      { type: 'paragraph', text: 'A **warm** two-bedroom.\nSecond line.' },
      { type: 'list', items: ['balcony', 'parking'], ordered: false },
      { type: 'list', items: ['one', 'two'], ordered: true },
    ]);
  });

  it('reads tables and pads or trims ragged rows', () => {
    const blocks = parseRichText(
      'Here is a quick comparison:\n\n| Unit | Beds | Rent |\n| --- | :---: | ---: |\n| A | 1 | 2,100 |\n| B | 2 |\n| C | 2 | 2,480 | extra |\n\nB is the best value.',
    );
    expect(blocks[1]).toEqual({
      type: 'table',
      header: ['Unit', 'Beds', 'Rent'],
      rows: [
        ['A', '1', '2,100'],
        ['B', '2', ''],
        ['C', '2', '2,480'],
      ],
    });
    expect(blocks[2]).toEqual({ type: 'paragraph', text: 'B is the best value.' });
  });

  it('reads code, images and document links, and keeps unknown text', () => {
    const blocks = parseRichText(
      '```\nline 1\nline 2\n```\n![Floor plan](https://example.com/plan.png)\n[Floor plans](https://example.com/plans.pdf)\n[Website](https://example.com/home)\n| not a table |',
    );
    expect(blocks).toEqual([
      { type: 'code', text: 'line 1\nline 2' },
      { type: 'image', alt: 'Floor plan', url: 'https://example.com/plan.png' },
      { type: 'document', name: 'Floor plans', url: 'https://example.com/plans.pdf' },
      {
        type: 'paragraph',
        text: '[Website](https://example.com/home)\n| not a table |',
      },
    ]);
  });

  it('reads bold, markdown links and bare links; other schemes stay text', () => {
    expect(
      parseInline('See **B**: [details](https://example.com/u) or https://example.com/x.'),
    ).toEqual([
      { type: 'text', text: 'See ', bold: false },
      { type: 'text', text: 'B', bold: true },
      { type: 'text', text: ': ', bold: false },
      { type: 'link', label: 'details', url: 'https://example.com/u' },
      { type: 'text', text: ' or ', bold: false },
      { type: 'link', label: 'https://example.com/x', url: 'https://example.com/x' },
      { type: 'text', text: '.', bold: false },
    ]);
    expect(parseInline('javascript:alert(1)')).toEqual([
      { type: 'text', text: 'javascript:alert(1)', bold: false },
    ]);
  });

  it('collapses long answers at whole blocks, always keeping one', () => {
    const blocks = parseRichText(`${'a'.repeat(2000)}\n\nshort`);
    expect(leadingBlocks(blocks, LONG_ANSWER_CHARS)).toHaveLength(1);
    const many = parseRichText('one\n\ntwo\n\nthree');
    expect(leadingBlocks(many, 7)).toHaveLength(2);
    expect(leadingBlocks(many, 5)).toHaveLength(1);
  });
});
