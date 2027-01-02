// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { encodeConversationEmailDraft } from '@aicaa/rocket-core';
import {
  GMAIL_DRAFT_PERMISSION_NEEDED,
  gmailDraftComposeUrl,
  selectGmailAttachment,
  conversationGmailDraftCardExtras,
  reconcileDraftAttachments,
  saveConversationGmailDraft,
  shouldUseGmailDraftUpload,
} from '@/lib/gmail/conversation-gmail-draft-save';
import { buildMimeMessage } from '@/lib/gmail/transport/mime';
import { buildGmailReply } from '@/lib/gmail/outbound/gmail-reply';
import type { OwnerEmailIntelligenceContext } from '@/lib/gmail/email-intelligence-review-service';

const PDF_BYTES = Buffer.alloc(795590, 7);
const STORED_PDF = Buffer.from('%PDF-1.7\n%%EOF');
const STORED_ID = 'att_' + 'a'.repeat(32);

const stubs = vi.hoisted(() => {
  const state: {
    rows: Array<{ actorKind: string; note: string }>;
    grantedScopes: string;
    drafts: Map<string, { id: string; message: Record<string, unknown> }>;
    created: number;
    updated: number;
    storedPdfAvailable?: boolean;
    lastWrite?: { draftId?: string; rawMime: string; threadId?: string; useUpload: boolean };
  } = {
    rows: [],
    grantedScopes:
      'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose',
    drafts: new Map(),
    created: 0,
    updated: 0,
  };
  return { state };
});

vi.mock('@/lib/core/attachments/http', () => ({ isAttachmentsEnabled: () => true }));
vi.mock('@/lib/core/attachments/service', () => ({
  getAttachment: async (
    _db: unknown,
    actor: { organizationId: string; actorId: string },
    id: string,
  ) =>
    stubs.state.storedPdfAvailable &&
    actor.organizationId === 'org_test' &&
    actor.actorId === 'owner_test' &&
    id === STORED_ID
      ? {
          available: true,
          origin: 'assistant_result',
          producer: 'browser-pdf',
          contentType: 'application/pdf',
          byteSize: STORED_PDF.length,
          sha256: createHash('sha256').update(STORED_PDF).digest('hex'),
          fileName: 'Report.pdf',
        }
      : null,
}));
vi.mock('@/lib/core/attachments/storage', () => ({
  getAttachmentStorage: () => ({
    get: async () => ({ bytes: STORED_PDF, contentType: 'application/pdf' }),
  }),
  storageKeyFor: (_org: string, _actor: string, id: string) => id,
}));
vi.mock('@/lib/db/runtime-db', () => ({
  loadDbRuntime: async () => ({
    getEmailIntelligenceSendByIdempotencyKey: async () => null,
    getCommunicationAccountByOrganization: async () => ({
      id: 'account_test',
      emailAddress: 'owner@example.com',
      status: 'connected',
    }),
    getGmailOAuthCredentialByAccountId: async () => ({
      grantedScopes: stubs.state.grantedScopes,
    }),
  }),
}));
vi.mock('@/lib/core/core-db', () => ({
  loadCoreIndex: async () => ({
    createCoreAuditEvent: async (
      _db: unknown,
      input: { action: string; actorKind: string; note: string },
    ) => {
      if (input.action === 'step6_answer')
        stubs.state.rows.push({ actorKind: input.actorKind, note: input.note });
    },
  }),
}));
vi.mock('@/lib/core/ask', () => ({ requestTextRetained: async () => true }));
vi.mock('@/lib/gmail/email-intelligence-config', () => ({
  isEmailIntelligenceSendEnabled: () => false,
}));
vi.mock('@/lib/gmail/email-intelligence-compose-service', () => ({
  requireSendCapability: async () => ({ accountId: 'account_test' }),
  submissionAmbiguous: () => true,
}));
vi.mock('@/lib/gmail/email-intelligence-review-service', () => ({
  loadOwnerGmailAccessToken: async () => ({ accessToken: 'test-token', accountId: 'account_test' }),
}));
vi.mock('@/lib/gmail/gmail-api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/gmail/gmail-api-client')>(
    '@/lib/gmail/gmail-api-client',
  );
  return {
    ...actual,
    getPrimaryGmailSignature: async () => '',
    getMessage: vi.fn(async ({ messageId }: { messageId: string }) => {
      if (messageId === '1a2c9ddbabc5b26b') {
        return {
          id: messageId,
          threadId: '1a2c989f3eaf610c',
          payload: {
            headers: [
              { name: 'Message-ID', value: '<anita@cibc.example>' },
              { name: 'Subject', value: 'PDS follow-up' },
            ],
          },
        };
      }
      if (messageId === '1a21f9e3bf5fabc0') {
        return {
          id: messageId,
          threadId: '1a21f9e3bf5fabc0',
          payload: {
            mimeType: 'multipart/mixed',
            parts: [
              {
                filename: '2.2 PDS_signed.pdf',
                mimeType: 'application/pdf',
                body: { attachmentId: 'att_pds', size: 795590 },
              },
            ],
          },
        };
      }
      throw new Error('missing');
    }),
    getAttachment: vi.fn(async () => ({
      data: PDF_BYTES.toString('base64url'),
      size: PDF_BYTES.length,
    })),
    createDraft: vi.fn(
      async (input: { rawMime: string; threadId?: string; useUpload: boolean }) => {
        stubs.state.created += 1;
        stubs.state.lastWrite = input;
        const id = 'draft_' + stubs.state.created;
        const messageId = 'msg_' + stubs.state.created;
        const saved = {
          id,
          message: {
            id: messageId,
            threadId: input.threadId,
            payload: {
              parts: input.rawMime.includes('Report.pdf')
                ? [
                    {
                      filename: 'Report.pdf',
                      body: { attachmentId: 'stored_pdf_part', size: STORED_PDF.length },
                    },
                  ]
                : input.rawMime.includes('2.2 PDS_signed.pdf')
                  ? [
                      {
                        filename: '2.2 PDS_signed.pdf',
                        body: { attachmentId: 'draft_att_pds', size: 795590 },
                      },
                    ]
                  : [],
            },
          },
        };
        stubs.state.drafts.set(id, saved);
        return saved;
      },
    ),
    updateDraft: vi.fn(
      async (input: {
        draftId: string;
        rawMime: string;
        threadId?: string;
        useUpload: boolean;
      }) => {
        stubs.state.updated += 1;
        stubs.state.lastWrite = input;
        const existing = stubs.state.drafts.get(input.draftId);
        if (!existing) {
          const { GmailDraftNotFoundError } = await import('@/lib/gmail/gmail-api-client');
          throw new GmailDraftNotFoundError();
        }
        existing.message.payload = {
          parts: input.rawMime.includes('Report.pdf')
            ? [
                {
                  filename: 'Report.pdf',
                  body: { attachmentId: 'stored_pdf_part', size: STORED_PDF.length },
                },
              ]
            : input.rawMime.includes('2.2 PDS_signed.pdf')
              ? [
                  {
                    filename: '2.2 PDS_signed.pdf',
                    body: { attachmentId: 'draft_att_pds', size: 795590 },
                  },
                ]
              : [],
        };
        return existing;
      },
    ),
    getDraft: vi.fn(async ({ draftId }: { draftId: string }) => {
      const existing = stubs.state.drafts.get(draftId);
      if (!existing) {
        const { GmailDraftNotFoundError } = await import('@/lib/gmail/gmail-api-client');
        throw new GmailDraftNotFoundError();
      }
      return existing;
    }),
    sendRawMessage: vi.fn(async () => {
      throw new Error('sendRawMessage must not be called from draft save');
    }),
  };
});

const original = {
  to: ['anita.arora@cibc.example'],
  cc: [],
  bcc: [],
  subject: 'Re: PDS follow-up',
  body: 'Please find the signed PDS attached.',
  replyToMessageId: '1a2c9ddbabc5b26b',
  attachments: [
    {
      key: 'pds',
      source: 'gmail',
      sourceMessageId: '1a21f9e3bf5fabc0',
      filename: '2.2 PDS_signed.pdf',
    },
    {
      key: 'paragon',
      source: 'paragon_pdf',
      filename: 'Paragon MLS Full Realtor PDF',
    },
  ],
};

const ctx = {
  owner: { ownerId: 'owner_test', organizationId: 'org_test' },
  db: {
    coreRequest: {
      findFirst: vi.fn(async () => ({ id: 'cr_test', parentId: null })),
    },
    coreAuditEvent: { findMany: async () => stubs.state.rows },
    coreKnowledgeEntry: { findFirst: async () => null },
  },
  now: '2026-12-31T10:00:00Z',
  requestId: 'route_test',
} as unknown as OwnerEmailIntelligenceContext;

beforeEach(() => {
  vi.clearAllMocks();
  stubs.state.rows = [{ actorKind: 'system', note: encodeConversationEmailDraft(original)! }];
  stubs.state.grantedScopes =
    'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose';
  stubs.state.drafts = new Map();
  stubs.state.created = 0;
  stubs.state.updated = 0;
  stubs.state.lastWrite = undefined;
  stubs.state.storedPdfAvailable = false;
});

afterEach(() => vi.unstubAllEnvs());

describe('conversation Gmail draft save', () => {
  it('builds threaded MIME with the Gmail attachment and keeps Paragon unattached', async () => {
    const built = buildGmailReply({
      from: { email: 'owner@example.com' },
      to: { email: 'anita.arora@cibc.example' },
      textBody: original.body,
      source: {
        id: '1a2c9ddbabc5b26b',
        threadId: '1a2c989f3eaf610c',
        payload: {
          headers: [
            { name: 'Message-ID', value: '<anita@cibc.example>' },
            { name: 'Subject', value: 'PDS follow-up' },
          ],
        },
      },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const raw = buildMimeMessage({
      ...built.message,
      attachments: [
        {
          filename: '2.2 PDS_signed.pdf',
          mimeType: 'application/pdf',
          content: PDF_BYTES,
          disposition: 'attachment',
        },
      ],
    });
    expect(raw).toContain('In-Reply-To: <anita@cibc.example>');
    expect(raw).toContain('filename="2.2 PDS_signed.pdf"');
    expect(built.threadId).toBe('1a2c989f3eaf610c');
  });

  it('reconciles attached only when filename and size match', () => {
    expect(
      reconcileDraftAttachments({
        requested: [{ key: 'pds', filename: '2.2 PDS_signed.pdf', sizeBytes: 795590 }],
        savedParts: [{ filename: '2.2 PDS_signed.pdf', sizeBytes: 795590, attachmentId: 'a1' }],
      })[0]?.status,
    ).toBe('attached');
    expect(
      reconcileDraftAttachments({
        requested: [{ key: 'pds', filename: '2.2 PDS_signed.pdf', sizeBytes: 795590 }],
        savedParts: [{ filename: '2.2 PDS_signed.pdf', sizeBytes: 12 }],
      })[0]?.status,
    ).toBe('missing');
  });

  it('selects the upload path only above the simple JSON threshold', () => {
    expect(shouldUseGmailDraftUpload(5 * 1024 * 1024)).toBe(false);
    expect(shouldUseGmailDraftUpload(5 * 1024 * 1024 + 1)).toBe(true);
  });

  it('returns a permission-needed state without sending when compose is missing', async () => {
    stubs.state.grantedScopes =
      'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
    const result = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: original,
    });
    expect(result.gmailSaveStatus).toBe('permission_needed');
    expect(result.gmailSaveMessage).toBe(GMAIL_DRAFT_PERMISSION_NEEDED);
    expect(stubs.state.created).toBe(0);
    const api = await import('@/lib/gmail/gmail-api-client');
    expect(api.sendRawMessage).not.toHaveBeenCalled();
  });

  it('saves once, reports Saved only after reconcile, and updates instead of duplicating', async () => {
    const first = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: original,
    });
    expect(first.gmailSaveStatus).toBe('incomplete');
    expect(first.gmailSaveMessage).toContain('some attachments could not be confirmed');
    expect(first.attached?.map((item) => item.filename)).toEqual(['2.2 PDS_signed.pdf']);
    expect(first.notAttached?.map((item) => item.filename)).toEqual([
      'Paragon MLS Full Realtor PDF',
    ]);
    expect(first.notAttached?.[0]?.reason).toBe('Not attached (not retrievable yet)');
    expect(first.attached?.some((item) => item.filename.includes('Paragon'))).toBe(false);
    expect(stubs.state.created).toBe(1);
    expect(stubs.state.lastWrite?.threadId).toBe('1a2c989f3eaf610c');

    const second = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: { ...original, body: 'Updated reply body.', gmailDraftId: first.draft.gmailDraftId },
    });
    expect(second.gmailSaveStatus).toBe('incomplete');
    expect(stubs.state.created).toBe(1);
    expect(stubs.state.updated).toBe(1);
    const api = await import('@/lib/gmail/gmail-api-client');
    expect(api.sendRawMessage).not.toHaveBeenCalled();
  });

  it('attaches a stored PDF by verified ID, and refuses a missing or foreign ID', async () => {
    stubs.state.storedPdfAvailable = true;
    const draft = {
      ...original,
      attachments: [
        {
          key: 'report',
          source: 'core',
          attachmentId: STORED_ID,
          filename: 'not-authoritative.pdf',
        },
      ],
    };
    const first = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft,
    });
    expect(first.gmailSaveStatus).toBe('saved');
    expect(first.attached?.[0]).toMatchObject({
      filename: 'Report.pdf',
      sizeBytes: STORED_PDF.length,
    });
    expect(stubs.state.lastWrite?.rawMime).toContain(STORED_PDF.toString('base64'));
    expect(first.gmailDraftUrl).toContain('/mail/u/owner%40example.com/');
    expect(stubs.state.created).toBe(1);
    const missing = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: {
        ...first.draft,
        attachments: [{ ...draft.attachments[0], attachmentId: 'att_' + 'b'.repeat(32) }],
      },
    });
    expect(missing.gmailSaveStatus).toBe('incomplete');
    expect(missing.attached).toEqual([]);
    expect(stubs.state.updated).toBe(1);
    expect(missing.gmailDraftUrl).toBeTruthy();
  });

  it('uses IDs or a unique normalized filename, never ambiguous matches', () => {
    const items = [
      {
        attachmentId: 'one',
        filename: '2.2 PDS_signed.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
      },
      { attachmentId: 'two', filename: 'Same.pdf', mimeType: 'application/pdf', sizeBytes: 2 },
      { attachmentId: 'three', filename: 'same.pdf', mimeType: 'application/pdf', sizeBytes: 3 },
    ];
    const req = { key: 'pds', source: 'gmail' };
    expect(
      selectGmailAttachment(items, { ...req, filename: ' 2.2 pds_signed.PDF ' })?.attachmentId,
    ).toBe('one');
    expect(selectGmailAttachment(items, { ...req, filename: 'SAME.PDF' })).toBeUndefined();
    expect(
      selectGmailAttachment(items, { ...req, attachmentId: 'missing', filename: 'Same.pdf' }),
    ).toBeUndefined();
    expect(selectGmailAttachment(items, { ...req, attachmentId: 'three' })?.attachmentId).toBe(
      'three',
    );
  });

  it('does not claim an inherited unsaved revision has been saved', async () => {
    const state = await conversationGmailDraftCardExtras(ctx, {
      ...original,
      gmailDraftId: 'old_draft',
      gmailMessageId: 'old_message',
    });
    expect(state.gmailSaveStatus).toBe('idle');
    expect(state.gmailSaveMessage).toContain('not yet saved');
    expect(state.notAttached[0]?.status).toBe('requested');
    expect(state.gmailDraftUrl).toBe(gmailDraftComposeUrl('old_message', 'owner@example.com'));
  });

  it('rebuilds MIME on replace and re-reconciles', async () => {
    const saved = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: original,
    });
    const { replaceConversationGmailDraftAttachment } =
      await import('@/lib/gmail/conversation-gmail-draft-save');
    const replaced = await replaceConversationGmailDraftAttachment(ctx, 'cr_test', {
      from: 'owner@example.com',
      key: 'pds',
      replacement: {
        key: 'pds',
        source: 'gmail',
        sourceMessageId: '1a21f9e3bf5fabc0',
        filename: '2.2 PDS_signed.pdf',
      },
      draft: saved.draft,
    });
    expect(replaced.attached?.[0]?.filename).toBe('2.2 PDS_signed.pdf');
    expect(stubs.state.updated).toBe(1);
  });

  it('rebuilds MIME on remove and re-reconciles', async () => {
    const saved = await saveConversationGmailDraft(ctx, 'cr_test', {
      from: 'owner@example.com',
      draft: original,
    });
    const { removeConversationGmailDraftAttachment } =
      await import('@/lib/gmail/conversation-gmail-draft-save');
    const removed = await removeConversationGmailDraftAttachment(ctx, 'cr_test', {
      from: 'owner@example.com',
      key: 'pds',
      draft: saved.draft,
    });
    expect(removed.attached ?? []).toEqual([]);
    expect(stubs.state.updated).toBe(1);
    expect(stubs.state.lastWrite?.rawMime.includes('2.2 PDS_signed.pdf')).toBe(false);
  });

  it('never introduces drafts.send or messages.send in the draft-save service', () => {
    const files = [
      'lib/gmail/conversation-gmail-draft-save.ts',
      'lib/gmail/gmail-api-client.ts',
      'app/api/v1/core/email-draft/save/route.ts',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/drafts\.send|\/drafts\/send/);
      if (file !== 'lib/gmail/gmail-api-client.ts') {
        expect(source).not.toMatch(/messages\/send|sendRawMessage/);
      }
    }
    const client = readFileSync(resolve(process.cwd(), 'lib/gmail/gmail-api-client.ts'), 'utf8');
    expect(client).toContain('createDraft');
    expect(client).not.toContain('drafts.send');
    expect(client).not.toMatch(/\/drafts\/send/);
  });
});
