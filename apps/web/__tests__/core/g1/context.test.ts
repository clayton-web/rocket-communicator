import { afterEach, describe, expect, it } from 'vitest';
import { assembleAskPrompt, type ContextTurn } from '@/lib/core/ask';
import {
  assembleG1AskPrompt,
  g1ObjectiveCap,
  relevance,
  G1_CONTEXT_CANDIDATES,
} from '@/lib/core/g1/assemble';

// All data here is synthetic.

const comps =
  'Synthetic comps (unfurnished):\n' +
  Array.from(
    { length: 8 },
    (_, i) =>
      '| ' +
      (i + 1) +
      ' | 2 bed 2 bath | ' +
      (1000 + i * 15) +
      ' sq ft | $' +
      (2800 + i * 30) +
      ' | Testville | https://listings.example.test/unit-' +
      (i + 1) +
      ' |',
  ).join('\n');

/** Newest first, as recentConversationTurns returns them. */
const conversation: ContextTurn[] = [
  {
    requestId: 't1',
    message: 'Recommend a rent',
    answer: 'Recommended $2,950 synthetic. Agreed by owner.',
  },
  {
    requestId: 't2',
    message: 'Also search Craigslist',
    answer:
      'I cannot search Craigslist (OTD-09). Send links or a saved-search alert email instead.',
  },
  {
    requestId: 't3',
    message: 'Find unfurnished rental comps for the synthetic unit',
    answer: comps,
  },
  { requestId: 't4', message: 'Chat: how was your weekend', answer: 'Fine, thanks.' },
  {
    requestId: 't5',
    message: 'Chat: remind me what time it is in Toronto',
    answer: 'Three hours ahead.',
  },
  { requestId: 't6', message: 'Chat: any news today', answer: 'Nothing notable.' },
  { requestId: 't7', message: 'Chat: thanks', answer: 'You are welcome.' },
  {
    requestId: 't8',
    message:
      'Unit features: 2 bed 2 bath, 1,050 sq ft, in-suite laundry, 1 parking, gym, available Feb 1',
    answer: 'Noted the unit features.',
  },
];
const message = 'Write the ad from my template using the unit features and the agreed rent';

afterEach(() => {
  delete process.env.CORE_G1_OBJECTIVE_CAP;
});

describe('G1 context: relevant turns inside the cap', () => {
  it('reads the objective cap from the environment only within 2,000 to 3,000', () => {
    expect(g1ObjectiveCap()).toBe(2000);
    for (const [raw, want] of [
      ['3000', 3000],
      ['2500', 2500],
      ['5000', 2000],
      ['1000', 2000],
      ['abc', 2000],
    ] as const) {
      process.env.CORE_G1_OBJECTIVE_CAP = raw;
      expect(g1ObjectiveCap()).toBe(want);
    }
  });

  it('scores shared words and stated facts', () => {
    expect(relevance(message, conversation[7]!)).toBeGreaterThan(
      relevance(message, conversation[4]!),
    );
    expect(relevance(message, conversation[0]!)).toBeGreaterThan(0);
  });

  it('old path: 6 newest turns only, so the unit features (8th turn back) are lost', () => {
    const old = assembleAskPrompt(message, conversation.slice(0, 6));
    expect(old.prompt).not.toContain('Unit features');
    expect(old.prompt).not.toContain('Ad template');
  });

  it('at 2,000: template, agreed rent and unit features all fit; at most 6 turns; oldest first', () => {
    const built = assembleG1AskPrompt(message, conversation, 2000);
    expect(built.prompt.length).toBeLessThanOrEqual(2000);
    expect(built.prompt).toContain('[Rental Services / ad-format]');
    expect(built.prompt).toContain('TO VIEW - Copy and Paste the link Below;');
    expect(built.prompt).toContain('Recommended $2,950 synthetic');
    expect(built.prompt).toContain('Unit features: 2 bed 2 bath, 1,050 sq ft');
    expect(built.included.length).toBeLessThanOrEqual(6);
    expect(built.included[0]).toBe('t8');
    expect(built.included.at(-1)).toBe('t1');
    expect(built.included).not.toContain('t4');
  });

  it('at 3,000: more of the comps table is carried', () => {
    const small = assembleG1AskPrompt(message, conversation, 2000);
    const large = assembleG1AskPrompt(message, conversation, 3000);
    expect(large.prompt.length).toBeLessThanOrEqual(3000);
    const linksIn = (p: string) => (p.match(/listings\.example\.test/g) ?? []).length;
    expect(linksIn(large.prompt)).toBeGreaterThan(linksIn(small.prompt));
  });

  it('never exceeds the cap for any message length and keeps the message first', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      requestId: 'm' + i,
      message: 'Q'.repeat(400),
      answer: 'A $2,950 agreed '.repeat(80),
    }));
    for (const cap of [2000, 3000]) {
      for (const len of [10, 500, 1200, 1800]) {
        const msg = 'comps '.repeat(Math.ceil(len / 6)).slice(0, len);
        const built = assembleG1AskPrompt(msg, many, cap);
        expect(built.prompt.length).toBeLessThanOrEqual(cap);
        expect(built.prompt.startsWith('Owner:\n' + msg)).toBe(true);
        expect(built.included.length).toBeLessThanOrEqual(6);
      }
    }
  });

  it('looks at no more than 10 candidates', () => {
    const turns = Array.from({ length: 14 }, (_, i) => ({
      requestId: 'c' + i,
      message: i === 12 ? 'Unit features: agreed rent $2,950' : 'Chat ' + i,
      answer: 'ok',
    }));
    const built = assembleG1AskPrompt(message, turns, 2000);
    expect(G1_CONTEXT_CANDIDATES).toBe(10);
    expect(built.included).not.toContain('c12');
  });
});
