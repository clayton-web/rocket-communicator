import { describe, expect, it } from 'vitest';
import { chooseThreadOnOpen, threadOnReturn } from '@/lib/core-chat/latest-thread';

const known = (requestId: string | null) => ({ known: true, requestId });
const unknown = { known: false, requestId: null };

describe('which thread /core opens', () => {
  it('opens the server latest when this browser remembers nothing', () => {
    expect(
      chooseThreadOnOpen({ localId: null, server: known('cr_s'), newConversationPending: false }),
    ).toBe('cr_s');
    expect(
      chooseThreadOnOpen({ localId: null, server: known(null), newConversationPending: false }),
    ).toBeNull();
  });

  it('opens the remembered thread when it is the server latest', () => {
    expect(
      chooseThreadOnOpen({ localId: 'cr_s', server: known('cr_s'), newConversationPending: false }),
    ).toBe('cr_s');
  });

  it('opens the server latest when the remembered thread differs', () => {
    expect(
      chooseThreadOnOpen({
        localId: 'cr_old',
        server: known('cr_new'),
        newConversationPending: false,
      }),
    ).toBe('cr_new');
  });

  it('falls back to the remembered thread when the server could not read the latest', () => {
    expect(
      chooseThreadOnOpen({ localId: 'cr_local', server: unknown, newConversationPending: false }),
    ).toBe('cr_local');
  });

  it('stays empty after "New conversation" until something is sent', () => {
    expect(
      chooseThreadOnOpen({ localId: null, server: known('cr_s'), newConversationPending: true }),
    ).toBeNull();
  });

  it('reopens a previous conversation the owner picked in this tab', () => {
    expect(
      chooseThreadOnOpen({
        localId: 'cr_old',
        server: known('cr_new'),
        newConversationPending: false,
        chosenPreviousId: 'cr_old',
      }),
    ).toBe('cr_old');
  });

  it('on return, switches only to a known, different latest thread', () => {
    expect(
      threadOnReturn({ openId: 'cr_a', server: known('cr_b'), newConversationPending: false }),
    ).toBe('cr_b');
    expect(
      threadOnReturn({ openId: 'cr_a', server: known('cr_a'), newConversationPending: false }),
    ).toBe('cr_a');
    expect(threadOnReturn({ openId: 'cr_a', server: unknown, newConversationPending: false })).toBe(
      'cr_a',
    );
    expect(
      threadOnReturn({ openId: 'cr_a', server: known(null), newConversationPending: false }),
    ).toBe('cr_a');
    expect(
      threadOnReturn({ openId: null, server: known('cr_b'), newConversationPending: true }),
    ).toBeNull();
    expect(
      threadOnReturn({
        openId: 'cr_old',
        server: known('cr_new'),
        newConversationPending: false,
        chosenPreviousId: 'cr_old',
      }),
    ).toBe('cr_old');
  });
});
