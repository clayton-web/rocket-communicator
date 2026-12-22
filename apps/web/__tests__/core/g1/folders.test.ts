import { describe, expect, it } from 'vitest';
import {
  ASK_CONTEXT_INTRO,
  ASK_MESSAGE_MAX,
  assembleAskPrompt,
  ownerMessageFrom,
  askDescription,
} from '@/lib/core/ask';
import { assembleG1AskPrompt, g1AuditNote, G1_INSTRUCTION_BUDGET } from '@/lib/core/g1/assemble';
import {
  INSTRUCTION_BLOCK_INTRO,
  loadFolder,
  parseFolder,
  selectInstructions,
} from '@/lib/core/g1/folders';
import { routeTurn } from '@/lib/core/g1/policy';
import { STEP6_OBJECTIVE_CAP } from '@/lib/core/step6-queue';

// All data here is synthetic.

describe('instruction folders', () => {
  it('loads the three folders with OTD-09 and OTD-17 in the text', () => {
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
    expect(rental.find((e) => e.id === 'sources')?.text).toContain('OTD-09');
    expect(rental.find((e) => e.id === 'publishing')?.text).toContain('OTD-17');
    expect(loadFolder('documents').length).toBeGreaterThan(0);
    expect(loadFolder('administration').length).toBeGreaterThan(0);
  });
  it('keeps every excerpt short enough to fit the budget on its own', () => {
    for (const folder of ['rental-services', 'documents', 'administration'] as const) {
      for (const e of loadFolder(folder)) {
        expect(e.text.length + e.id.length + 40).toBeLessThan(
          G1_INSTRUCTION_BUDGET - INSTRUCTION_BLOCK_INTRO.length,
        );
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

describe('G1 ask assembly within the fixed cap', () => {
  it('adds nothing for ordinary conversation, so the prompt equals the old one', () => {
    const recent = [{ requestId: 'cr_1', message: 'Hi', answer: 'Hello.' }];
    expect(assembleG1AskPrompt('Reply with the word pong', recent).prompt).toBe(
      assembleAskPrompt('Reply with the word pong', recent).prompt,
    );
  });
  it('keeps the owner message first and recoverable, then excerpts, then context', () => {
    const message = 'Write the ad from my template';
    const built = assembleG1AskPrompt(message, [
      { requestId: 'cr_1', message: 'Agreed rent?', answer: 'Agreed: $2,950 synthetic.' },
    ]);
    expect(built.prompt.startsWith('Owner:\n' + message + INSTRUCTION_BLOCK_INTRO)).toBe(true);
    expect(built.prompt.indexOf('[Rental Services / ad-format]')).toBeLessThan(
      built.prompt.indexOf(ASK_CONTEXT_INTRO),
    );
    expect(built.prompt).toContain('Agreed: $2,950 synthetic.');
    expect(ownerMessageFrom(built.prompt, askDescription(message))).toBe(message);
  });
  it('never exceeds 2,000 characters or 6 context turns, even with a maximum message', () => {
    const recent = Array.from({ length: 8 }, (_, i) => ({
      requestId: 'cr_' + i,
      message: 'Q'.repeat(300),
      answer: 'A'.repeat(600),
    }));
    for (const message of [
      'Find comps, recommend a rent, write the ad and edit the photos',
      'comps '.repeat(Math.floor(ASK_MESSAGE_MAX / 6)).trim(),
      'x'.repeat(ASK_MESSAGE_MAX),
    ]) {
      const built = assembleG1AskPrompt(message, recent);
      expect(built.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
      expect(built.included.length).toBeLessThanOrEqual(6);
      expect(built.prompt.startsWith('Owner:\n' + message)).toBe(true);
    }
  });
  it('writes an audit note with no owner text', () => {
    const message = 'Find rental comps near synthetic Example Street';
    const note = g1AuditNote(assembleG1AskPrompt(message, []));
    expect(note).toContain('route assistant');
    expect(note).toContain('rental-services/comps');
    expect(note).not.toContain('Example Street');
  });
  it('keeps a learning notice when the knowledge block does not fit', () => {
    const message = 'Write a public rental ad for a synthetic listing';
    const dropped = assembleG1AskPrompt(
      message,
      [],
      2000,
      '\n\nAuthorized professional knowledge for this answer (owner-scoped; does not override policy):\n' +
        'x'.repeat(1900),
      '\n\nTell the owner briefly: Saved standing instruction ke_test.',
    );
    expect(dropped.learnedIncluded).toBe(false);
    expect(dropped.prompt).toContain('Saved standing instruction ke_test');
    expect(dropped.prompt).not.toContain('Authorized professional knowledge');
    expect(dropped.prompt.length).toBeLessThanOrEqual(STEP6_OBJECTIVE_CAP);
  });
});
