'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  ConversationEmailAttachmentManifestItem,
  ConversationEmailAttachmentRequest,
  ConversationEmailDraft,
} from '@aicaa/rocket-core';
import { CORE_API_PREFIX } from '@/lib/core/website-paths';
import { GrantGmailDraftPermissionButton } from './grant-gmail-draft-permission-button';

interface DraftState {
  draft: ConversationEmailDraft;
  from: string;
  status: 'draft' | 'pending' | 'accepted' | 'ambiguous' | 'failed' | 'discarded';
  updatedAt: string | null;
  signatureAvailable: boolean;
  sendEnabled: boolean;
  learningProposal?: { id: string; body: string } | null;
  composeEnabled?: boolean;
  gmailSaveStatus?: 'idle' | 'saved' | 'permission_needed' | 'missing' | 'incomplete';
  gmailSaveMessage?: string | null;
  gmailDraftUrl?: string | null;
  attached?: ConversationEmailAttachmentManifestItem[];
  notAttached?: ConversationEmailAttachmentManifestItem[];
}

function editable(draft: ConversationEmailDraft) {
  return {
    to: draft.to.join(', '),
    cc: draft.cc.join(', '),
    bcc: draft.bcc.join(', '),
    subject: draft.subject,
    body: draft.body,
  };
}

type Editor = ReturnType<typeof editable>;
const url = CORE_API_PREFIX + '/email-draft';
const fieldNames = { to: 'To', cc: 'Cc', bcc: 'Bcc', subject: 'Subject' } as const;

function formatSize(bytes: number | null | undefined) {
  if (bytes == null) return '';
  if (bytes < 1024) return bytes + ' B';
  return (bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1) + ' KB';
}

export function EmailDraftCard({ requestId, fallback }: { requestId: string; fallback: string }) {
  const [state, setState] = useState<DraftState | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  function hydrate(value: DraftState) {
    setState(value);
    setEditor(editable(value.draft));
  }

  useEffect(() => {
    let cancelled = false;
    void fetch(url + '?requestId=' + encodeURIComponent(requestId), { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('Unavailable');
        const value = (await res.json()) as DraftState;
        if (!cancelled) hydrate(value);
      })
      .catch(() => {
        if (!cancelled) setError('Draft card unavailable.');
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  function currentDraft(): ConversationEmailDraft | null {
    if (!state || !editor) return null;
    const addresses = (value: string) =>
      value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    return {
      ...state.draft,
      ...editor,
      to: addresses(editor.to),
      cc: addresses(editor.cc),
      bcc: addresses(editor.bcc),
    };
  }

  async function post(path: string, body: unknown) {
    const res = await fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res;
  }

  async function decide(action: 'send' | 'discard') {
    const draft = currentDraft();
    if (!state || !draft || state.status !== 'draft' || inFlight.current) return;
    inFlight.current = true;
    setDeciding(true);
    setError('');
    try {
      const res = await post('', {
        requestId,
        action,
        from: state.from,
        draft,
      });
      if (res.status === 400) {
        setError('Check the email addresses, subject and body before sending.');
        inFlight.current = false;
        setDeciding(false);
        return;
      }
      if (!res.ok) throw new Error('Decision unavailable');
      hydrate((await res.json()) as DraftState);
      inFlight.current = false;
      setDeciding(false);
    } catch {
      setError('Action unconfirmed. Reopen the conversation to check status; do not resend.');
    }
  }

  async function saveToGmail(recreate = false) {
    const draft = currentDraft();
    if (!state || !draft || state.status !== 'draft' || inFlight.current) return;
    inFlight.current = true;
    setDeciding(true);
    setError('');
    try {
      const res = await post('/save', {
        requestId,
        from: state.from,
        draft,
        recreate,
      });
      if (res.status === 400) {
        setError('Check the email addresses, subject and body before saving.');
        inFlight.current = false;
        setDeciding(false);
        return;
      }
      if (!res.ok) throw new Error('Save unavailable');
      hydrate((await res.json()) as DraftState);
      inFlight.current = false;
      setDeciding(false);
    } catch {
      setError('Save unconfirmed. Reopen the conversation to check the Gmail draft.');
      inFlight.current = false;
      setDeciding(false);
    }
  }

  async function changeAttachment(
    action: 'remove' | 'replace',
    key: string,
    replacement?: ConversationEmailAttachmentRequest,
  ) {
    const draft = currentDraft();
    if (!state || !draft || state.status !== 'draft' || inFlight.current) return;
    inFlight.current = true;
    setDeciding(true);
    setError('');
    try {
      const res = await post('/attachments', {
        requestId,
        from: state.from,
        action,
        key,
        draft,
        ...(replacement ? { replacement } : {}),
      });
      if (!res.ok) throw new Error('Attachment change unavailable');
      hydrate((await res.json()) as DraftState);
    } catch {
      setError('Attachment change unconfirmed. Reopen the conversation to check the draft.');
    }
    inFlight.current = false;
    setDeciding(false);
  }

  if (!state || !editor)
    return (
      <div style={{ whiteSpace: 'pre-wrap' }}>
        {fallback}
        {error && <p role="status">{error}</p>}
      </div>
    );
  const locked = deciding || state.status !== 'draft';
  const changed =
    state.status === 'draft' && JSON.stringify(editor) !== JSON.stringify(editable(state.draft));
  const status =
    state.status === 'accepted'
      ? 'Sent'
      : state.status === 'discarded'
        ? 'Discarded'
        : state.status === 'pending' || state.status === 'ambiguous'
          ? 'Delivery unconfirmed — do not resend'
          : state.status === 'failed'
            ? 'Failed — create a new draft if needed'
            : 'Email draft';
  const attached = (state.attached ?? []).filter((item) => item.status === 'attached');
  const requested = (state.notAttached ?? []).filter((item) => item.status === 'requested');
  const notAttached = (state.notAttached ?? []).filter((item) => item.status !== 'requested');
  return (
    <section
      aria-label="Email draft"
      style={{
        display: 'grid',
        gap: 8,
        border: '1px solid currentColor',
        borderRadius: 12,
        padding: 12,
      }}
    >
      <strong>
        {status}
        {state.updatedAt ? ' · ' + new Date(state.updatedAt).toLocaleString() : ''}
      </strong>
      <label>
        From
        <input readOnly value={state.from} style={{ width: '100%' }} />
      </label>
      {(['to', 'cc', 'bcc', 'subject'] as const).map((field) => (
        <label key={field}>
          {fieldNames[field]}
          <input
            disabled={locked}
            readOnly={field === 'subject' && Boolean(state.draft.replyToMessageId)}
            value={editor[field]}
            onChange={(e) => setEditor({ ...editor, [field]: e.target.value })}
            style={{ width: '100%' }}
          />
        </label>
      ))}
      {state.draft.replyToMessageId && (
        <p>Reply subject stays fixed to preserve the Gmail thread.</p>
      )}
      <label>
        Body
        <textarea
          disabled={locked}
          value={editor.body}
          onChange={(e) => setEditor({ ...editor, body: e.target.value })}
          rows={8}
          style={{ width: '100%' }}
        />
      </label>
      {attached.length > 0 && (
        <div>
          <strong>Attached</strong>
          <ul>
            {attached.map((item) => (
              <li key={item.key}>
                {item.filename}
                {item.sizeBytes != null ? ' · ' + formatSize(item.sizeBytes) : ''}{' '}
                <a
                  href={
                    url +
                    '/attachments/' +
                    encodeURIComponent(item.key) +
                    '?requestId=' +
                    encodeURIComponent(requestId)
                  }
                >
                  Open
                </a>{' '}
                {state.status === 'draft' && (
                  <>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => void changeAttachment('remove', item.key)}
                    >
                      Remove
                    </button>{' '}
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => {
                        const filename = window.prompt('Replacement Gmail filename');
                        const sourceMessageId = window.prompt('Replacement Gmail message ID');
                        if (!filename || !sourceMessageId) return;
                        void changeAttachment('replace', item.key, {
                          key: item.key,
                          source: 'gmail',
                          sourceMessageId,
                          filename,
                        });
                      }}
                    >
                      Replace
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {requested.length > 0 && (
        <div>
          <strong>Requested attachments — save to confirm</strong>
          <ul>
            {requested.map((item) => (
              <li key={item.key}>{item.filename}</li>
            ))}
          </ul>
        </div>
      )}
      {notAttached.length > 0 && (
        <div>
          <strong>Not attached</strong>
          <ul>
            {notAttached.map((item) => (
              <li key={item.key}>
                {item.filename}
                {item.reason ? ' — ' + item.reason : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {changed && state.gmailDraftUrl ? (
        <p role="status">Changes not yet saved to Gmail.</p>
      ) : (
        state.gmailSaveMessage && <p role="status">{state.gmailSaveMessage}</p>
      )}
      {state.gmailDraftUrl && (
        <p>
          <a href={state.gmailDraftUrl} target="_blank" rel="noreferrer">
            {changed || state.gmailSaveStatus === 'idle'
              ? 'Open last saved Gmail draft'
              : 'Open Gmail draft'}
          </a>
        </p>
      )}
      {state.status === 'draft' && state.composeEnabled === false && (
        <p>
          Gmail draft permission needed <GrantGmailDraftPermissionButton />
        </p>
      )}
      {state.status === 'draft' && !state.sendEnabled && (
        <p>
          {state.signatureAvailable
            ? 'Gmail sending is unavailable.'
            : 'Gmail signature or reply source could not be loaded. Sending is disabled.'}
        </p>
      )}
      {state.status === 'draft' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={locked || !editor.subject.trim() || !editor.to.trim() || !editor.body.trim()}
            onClick={() => void saveToGmail(state.gmailSaveStatus === 'missing')}
          >
            {state.gmailSaveStatus === 'missing' ? 'Save new Gmail draft' : 'Save to Gmail Drafts'}
          </button>
          <button
            type="button"
            disabled={
              locked ||
              !state.sendEnabled ||
              !editor.subject.trim() ||
              !editor.to.trim() ||
              !editor.body.trim()
            }
            onClick={() => void decide('send')}
          >
            Send
          </button>
          <button
            type="button"
            disabled={locked || !state.from}
            onClick={() => void decide('discard')}
          >
            Discard
          </button>
        </div>
      )}
      {state.learningProposal && (
        <p>
          Possible preference: {state.learningProposal.body} To save it, reply “confirm proposal{' '}
          {state.learningProposal.id}”.
        </p>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
