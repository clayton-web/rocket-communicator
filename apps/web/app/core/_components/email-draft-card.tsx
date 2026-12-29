'use client';

import { useEffect, useRef, useState } from 'react';
import type { ConversationEmailDraft } from '@aicaa/rocket-core';
import { CORE_API_PREFIX } from '@/lib/core/website-paths';

interface DraftState {
  draft: ConversationEmailDraft;
  from: string;
  status: 'draft' | 'pending' | 'accepted' | 'ambiguous' | 'failed' | 'discarded';
  updatedAt: string | null;
  signatureAvailable: boolean;
  sendEnabled: boolean;
  learningProposal?: { id: string; body: string } | null;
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

export function EmailDraftCard({ requestId, fallback }: { requestId: string; fallback: string }) {
  const [state, setState] = useState<DraftState | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState('');
  // Ref is for event-time double-click prevention only; rendering uses state.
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

  async function decide(action: 'send' | 'discard') {
    if (!state || !editor || state.status !== 'draft' || inFlight.current) return;
    inFlight.current = true;
    setDeciding(true);
    setError('');
    try {
      const addresses = (value: string) =>
        value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          action,
          from: state.from,
          draft: {
            ...state.draft,
            ...editor,
            to: addresses(editor.to),
            cc: addresses(editor.cc),
            bcc: addresses(editor.bcc),
          },
        }),
      });
      // Route validation occurs before the ledger claim. Let the owner correct their input.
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
      // Ambiguous delivery: retain the lock, never automatically retry.
      setError('Action unconfirmed. Reopen the conversation to check status; do not resend.');
    }
  }

  if (!state || !editor)
    return (
      <div style={{ whiteSpace: 'pre-wrap' }}>
        {fallback}
        {error && <p role="status">{error}</p>}
      </div>
    );
  const locked = deciding || state.status !== 'draft';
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
      {state.status === 'draft' && !state.sendEnabled && (
        <p>
          {state.signatureAvailable
            ? 'Gmail sending is unavailable.'
            : 'Gmail signature or reply source could not be loaded. Sending is disabled.'}
        </p>
      )}
      {state.status === 'draft' && (
        <div style={{ display: 'flex', gap: 8 }}>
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
