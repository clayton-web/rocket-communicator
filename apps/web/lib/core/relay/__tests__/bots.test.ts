import { describe, expect, it } from 'vitest';
import { chooseBot, parseRelayBots } from '../bots';

// Synthetic configuration only; no URLs or keys.
const raw = JSON.stringify([
  {
    id: 'research',
    label: 'Rocket Research',
    folders: ['rental-services'],
    urlEnv: 'ROCKET_RELAY_RESEARCH_URL',
    keyEnv: 'ROCKET_RELAY_RESEARCH_KEY',
  },
  {
    id: 'documents',
    label: 'Rocket Documents',
    folders: ['documents'],
    urlEnv: 'ROCKET_RELAY_DOCS_URL',
    keyEnv: 'ROCKET_RELAY_DOCS_KEY',
  },
  { id: 'Bad Id', label: 'x', folders: [], urlEnv: 'ROCKET_RELAY_X', keyEnv: 'ROCKET_RELAY_Y' },
  { id: 'leak', label: 'x', folders: [], urlEnv: 'https://example.test', keyEnv: 'ROCKET_RELAY_Y' },
]);

describe('relay bot registry (manual configuration)', () => {
  it('keeps valid entries and drops malformed ones', () => {
    const bots = parseRelayBots(raw);
    expect(bots.map((b) => b.id)).toEqual(['research', 'documents']);
    expect(parseRelayBots('not json')).toEqual([]);
    expect(parseRelayBots(undefined)).toEqual([]);
  });
  it('chooses the owner-named bot, else the folder bot, else Core', () => {
    const bots = parseRelayBots(raw);
    expect(chooseBot(bots, [], 'documents')).toMatchObject({ kind: 'bot', reason: 'owner' });
    expect(chooseBot(bots, [], 'paragon')).toEqual({ kind: 'ask_owner', reason: 'unknown_bot' });
    expect(chooseBot(bots, ['rental-services'])).toMatchObject({
      kind: 'bot',
      bot: { id: 'research' },
    });
    expect(chooseBot(bots, ['administration'])).toEqual({
      kind: 'core',
      reason: 'no_bot_for_folder',
    });
    expect(chooseBot(bots, [])).toEqual({ kind: 'core', reason: 'no_folder' });
    expect(chooseBot([], ['rental-services'])).toEqual({
      kind: 'core',
      reason: 'no_bot_for_folder',
    });
  });
});
