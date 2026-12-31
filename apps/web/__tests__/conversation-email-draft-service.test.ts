// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeConversationEmailDraft } from '@aicaa/rocket-core';
import {
  decideConversationEmailDraft,
  readConversationEmailDraft,
} from '@/lib/gmail/conversation-email-draft';
import type { OwnerEmailIntelligenceContext } from '@/lib/gmail/email-intelligence-review-service';

const stubs = vi.hoisted(() => {
  type Ledger = {
    id: string;
    kind: string;
    conversationRequestId: string;
    communicationAccountId: string;
    status: string;
    updatedAt: string;
  };
  const state: { ledger: Ledger | null; rows: Array<{ actorKind: string; note: string }> } = {
    ledger: null,
    rows: [],
  };
  const send = vi.fn(async (_command: unknown) => ({
    ok: true as const,
    acceptance: { providerMessageId: 'test-message', providerThreadId: 'test-thread' },
  }));
  const settle = vi.fn(async (_db: unknown, input: { status: string }) => {
    if (state.ledger) state.ledger.status = input.status;
    return state.ledger;
  });
  const claim = vi.fn(async (_db: unknown, _input: unknown) => {
    state.ledger = {
      id: 'send_test',
      kind: 'conversation',
      conversationRequestId: 'cr_test',
      communicationAccountId: 'account_test',
      status: 'pending',
      updatedAt: '2026-12-27T10:00:00Z',
    };
    return { outcome: 'created', send: state.ledger };
  });
  const audit = vi.fn(
    async (_db: unknown, input: { action: string; actorKind: string; note: string }) => {
      if (input.action === 'step6_answer')
        state.rows.push({ actorKind: input.actorKind, note: input.note });
    },
  );
  const findRequest = vi.fn(async (_query: unknown): Promise<{ id: string } | null> => ({
    id: 'cr_test',
  }));
  const signature = vi.fn(async () => '<div>Test signature</div>');
  return { state, send, settle, claim, audit, findRequest, signature };
});
vi.mock('@/lib/db/runtime-db', () => ({
  loadDbRuntime: async () => ({
    getEmailIntelligenceSendByIdempotencyKey: async () => stubs.state.ledger,
    getCommunicationAccountByOrganization: async () => ({
      id: 'account_test',
      emailAddress: 'owner@example.com',
      status: 'connected',
    }),
    getGmailOAuthCredentialByAccountId: async () => ({
      grantedScopes:
        'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
    }),
    claimEmailIntelligenceSend: stubs.claim,
    settleEmailIntelligenceSend: stubs.settle,
  }),
}));
vi.mock('@/lib/core/core-db', () => ({
  loadCoreIndex: async () => ({ createCoreAuditEvent: stubs.audit }),
}));
vi.mock('@/lib/core/ask', () => ({ requestTextRetained: async () => true }));
vi.mock('@/lib/gmail/email-intelligence-config', () => ({
  isEmailIntelligenceSendEnabled: () => true,
}));
vi.mock('@/lib/gmail/email-intelligence-compose-service', () => ({
  requireSendCapability: async () => ({ accountId: 'account_test' }),
  submissionAmbiguous: () => true,
}));
vi.mock('@/lib/gmail/email-intelligence-review-service', () => ({
  loadOwnerGmailAccessToken: async () => ({ accessToken: 'test-token', accountId: 'account_test' }),
}));
vi.mock('@/lib/gmail/gmail-api-client', () => ({
  getPrimaryGmailSignature: stubs.signature,
  getMessage: vi.fn(),
}));
vi.mock('@/lib/gmail/transport/gmail-transport', () => ({
  createGmailTransport: () => ({ send: stubs.send }),
}));

const original = {
  to: ['test@example.com'],
  cc: [],
  bcc: [],
  subject: 'Test',
  body: 'Original draft.',
  replyToMessageId: null,
};
const ctx = {
  owner: { ownerId: 'owner_test', organizationId: 'org_test' },
  db: {
    coreRequest: { findFirst: stubs.findRequest },
    coreAuditEvent: { findMany: async () => stubs.state.rows },
    coreKnowledgeEntry: { findFirst: async () => null },
  },
  now: '2026-12-27T10:00:00Z',
  requestId: 'route_test',
} as unknown as OwnerEmailIntelligenceContext;
const edited = { ...original, body: 'Edited body.\n\nTest signature' };
const decision = { action: 'send' as const, from: 'owner@example.com', draft: edited };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CORE_G1_LEARNING', 'false');
  stubs.state.ledger = null;
  stubs.state.rows = [{ actorKind: 'system', note: encodeConversationEmailDraft(original)! }];
  stubs.findRequest.mockResolvedValue({ id: 'cr_test' });
});

afterEach(() => vi.unstubAllEnvs());

describe('owner conversation email decisions', () => {
  it('loads the signature but does not submit or claim while opening the card', async () => {
    const result = await readConversationEmailDraft(ctx, 'cr_test');
    expect(result.draft.body).toContain('Test signature');
    expect(stubs.claim).not.toHaveBeenCalled();
    expect(stubs.send).not.toHaveBeenCalled();
    expect(stubs.findRequest).toHaveBeenCalledWith({
      where: {
        id: 'cr_test',
        organizationId: 'org_test',
        actorId: 'owner_test',
        workflowId: 'step6.readonly',
        status: 'completed',
      },
    });
  });
  it('sends the exact reviewed body once and keeps the same result across retries', async () => {
    expect((await decideConversationEmailDraft(ctx, 'cr_test', decision)).status).toBe('accepted');
    expect((await decideConversationEmailDraft(ctx, 'cr_test', decision)).status).toBe('accepted');
    expect(stubs.send).toHaveBeenCalledTimes(1);
    expect(stubs.send).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.objectContaining({ textBody: edited.body }) }),
    );
    expect(stubs.claim).toHaveBeenCalledWith(
      ctx.db,
      expect.objectContaining({
        conversationRequestId: 'cr_test',
        kind: 'conversation',
        idempotencyKey: 'core-email:cr_test',
      }),
    );
    expect(stubs.state.rows).toHaveLength(2);
    expect(stubs.audit).toHaveBeenCalledWith(
      ctx.db,
      expect.objectContaining({ action: 'conversation_email_edit' }),
    );
  });
  it('discards without sending and prevents a subsequent send on the same card', async () => {
    expect(
      (await decideConversationEmailDraft(ctx, 'cr_test', { ...decision, action: 'discard' }))
        .status,
    ).toBe('discarded');
    expect((await decideConversationEmailDraft(ctx, 'cr_test', decision)).status).toBe('discarded');
    expect(stubs.send).not.toHaveBeenCalled();
    expect(stubs.signature).not.toHaveBeenCalled();
  });
  it('validates edited recipients before consuming the one-shot decision', async () => {
    await expect(
      decideConversationEmailDraft(ctx, 'cr_test', {
        ...decision,
        draft: { ...edited, to: ['not-an-email'] },
      }),
    ).rejects.toThrow('Invalid or mismatched email draft');
    expect(stubs.claim).not.toHaveBeenCalled();
    expect(stubs.send).not.toHaveBeenCalled();
    expect(stubs.signature).not.toHaveBeenCalled();
  });
  it('does not count the automatically applied signature as an owner edit', async () => {
    const hydrated = await readConversationEmailDraft(ctx, 'cr_test');
    await decideConversationEmailDraft(ctx, 'cr_test', { ...decision, draft: hydrated.draft });
    const metrics = stubs.audit.mock.calls.find(
      ([, input]) => input.action === 'conversation_email_edit',
    )?.[1];
    expect(JSON.parse(metrics!.note).changedFields).toEqual([]);
  });
  it('never retries a submission with an unknown outcome', async () => {
    stubs.send.mockRejectedValueOnce(new Error('Connection interrupted'));
    await expect(decideConversationEmailDraft(ctx, 'cr_test', decision)).rejects.toThrow(
      'Connection interrupted',
    );
    expect((await decideConversationEmailDraft(ctx, 'cr_test', decision)).status).toBe('pending');
    expect(stubs.send).toHaveBeenCalledTimes(1);
  });
  it('does not submit an unauthorized or missing request', async () => {
    stubs.findRequest.mockResolvedValue(null);
    await expect(decideConversationEmailDraft(ctx, 'cr_other', decision)).rejects.toThrow(
      'Email draft was not found',
    );
    expect(stubs.claim).not.toHaveBeenCalled();
    expect(stubs.send).not.toHaveBeenCalled();
  });
});
