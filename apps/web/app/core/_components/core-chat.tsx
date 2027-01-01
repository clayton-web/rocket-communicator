'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  bannerForFailure,
  isAlreadyTerminal,
  noticeForFailure,
  listConversations,
  readAttachment,
  readConversation,
  readState,
  rejectApproval,
  sendAsk,
  sendCancel,
  uploadAttachment,
} from '@/lib/core-chat/api';
import {
  MAX_POLL_DURATION_MS,
  MESSAGE_MAX,
  NOTICE_TEXT,
  BANNER_TEXT,
  applyPayload,
  canSend,
  followUpParent,
  isActive,
  itemToTurn,
  phaseOf,
  pollWaitMs,
  shouldStopPolling,
  type ConversationBanner,
  type ConversationSummary,
  type ConversationTurn,
  type PendingAttachment,
  type TurnAttachment,
} from '@/lib/core-chat/model';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENTS_PER_TURN_MAX,
  attachmentPickError,
} from '@/lib/core-chat/attachments';
import {
  SERVER_LATEST_UNKNOWN,
  chooseThreadOnOpen,
  threadOnReturn,
  type ServerLatestThread,
} from '@/lib/core-chat/latest-thread';
import { RichAnswer } from './rich-answer';
import { EmailDraftCard } from './email-draft-card';
import styles from '../core-chat.module.css';

/**
 * The browser remembers which thread to open, as the Android app remembers it on the phone.
 * Only the newest request id and the unsent draft are kept; message text stays on the server.
 * The /core page also reads the owner's latest thread on the server, so another browser or
 * device opens the same thread (see lib/core-chat/latest-thread.ts for the choice rules).
 */
const KEY_LATEST = 'rocket.core.latestRequestId';
const KEY_DRAFT = 'rocket.core.draft';
const KEY_THEME = 'rocket.core.theme';
/**
 * Set for this tab while the owner chose "New conversation" and has not sent anything yet,
 * so reopening /core in the same tab stays empty instead of reopening the latest thread.
 */
const KEY_NEW = 'rocket.core.newConversation';
/**
 * Set for this tab while the owner reopened a previous conversation, so a later
 * refresh does not jump back to the latest thread until they send or start a new one.
 */
const KEY_CHOSEN = 'rocket.core.chosenConversation';

type Theme = 'system' | 'light' | 'dark';

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value === null || value === '') window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode); the chat still works for this visit.
  }
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // Storage unavailable; the choice lasts for this page only.
  }
}

function newKey(prefix: string): string {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${id}`;
}

const themeListeners = new Set<() => void>();

function subscribeTheme(listener: () => void) {
  themeListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    themeListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readTheme(): Theme {
  const saved = readStored(KEY_THEME);
  return saved === 'light' || saved === 'dark' ? saved : 'system';
}

function serverTheme(): Theme {
  return 'system';
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function CoreChat({
  serverLatest = SERVER_LATEST_UNKNOWN,
  attachmentsEnabled = false,
}: {
  /** The owner's latest thread, read on the server for this page load. */
  serverLatest?: ServerLatestThread;
  /** ATTACHMENTS_ENABLED on the server. Hidden when false. */
  attachmentsEnabled?: boolean;
} = {}) {
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [draft, setDraftState] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [banner, setBanner] = useState<ConversationBanner | null>(null);
  const [correctingKey, setCorrectingKey] = useState<string | null>(null);
  const [conversationsOpen, setConversationsOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsFailed, setConversationsFailed] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The saved theme lives in localStorage, which the server cannot see. Render "system" on
  // the server and during hydration, then the saved choice, so hydration never mismatches.
  const theme = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);

  const turnsRef = useRef(turns);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const pagingHead = useRef<string | null>(null);
  const follows = useRef(new Map<string, { cancelled: boolean }>());
  /** Client status checks only. Hiding the page never cancels the server request. */
  const pollingPaused = useRef(
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const localCounter = useRef(0);
  const checkAgainRef = useRef<(requestId: string) => Promise<void>>(async () => {});
  const loadThreadRef = useRef<(head?: string | null) => Promise<void>>(async () => {});
  const router = useRouter();
  const serverLatestRef = useRef(serverLatest);
  const openedOnce = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);

  const updateTurn = useCallback(
    (
      match: (t: ConversationTurn) => boolean,
      change: (t: ConversationTurn) => ConversationTurn,
    ) => {
      setTurns((current) => current.map((t) => (match(t) ? change(t) : t)));
    },
    [],
  );

  const setDraft = useCallback((text: string) => {
    setDraftState(text);
    writeStored(KEY_DRAFT, text);
  }, []);

  const stopFollow = useCallback((requestId: string) => {
    const token = follows.current.get(requestId);
    if (token) token.cancelled = true;
    follows.current.delete(requestId);
  }, []);

  const follow = useCallback(
    async (requestId: string) => {
      if (pollingPaused.current) return;
      stopFollow(requestId);
      const token = { cancelled: false };
      follows.current.set(requestId, token);
      const started = Date.now();
      let attempt = 0;
      while (!token.cancelled) {
        const elapsed = Date.now() - started;
        if (elapsed >= MAX_POLL_DURATION_MS) {
          updateTurn(
            (t) => t.requestId === requestId,
            (t) => ({ ...t, stillChecking: true }),
          );
        }
        const wait = pollWaitMs(attempt, elapsed);
        await sleep(wait);
        if (token.cancelled) break;
        attempt += 1;
        const result = await readState(requestId);
        if (token.cancelled) break;
        if (result.ok) {
          updateTurn(
            (t) => t.requestId === requestId,
            (t) => applyPayload(t, result.value),
          );
          setBanner((b) => (b === 'offline' ? null : b));
          if (shouldStopPolling(result.value.status)) break;
        } else {
          const next = bannerForFailure(result);
          if (next) setBanner(next);
          if (result.reason === 'signed_out' || result.reason === 'not_found') break;
        }
      }
      if (follows.current.get(requestId) === token) follows.current.delete(requestId);
    },
    [stopFollow, updateTurn],
  );

  const refreshOnce = useCallback(
    async (requestId: string) => {
      const result = await readState(requestId);
      if (result.ok) {
        updateTurn(
          (t) => t.requestId === requestId,
          (t) => applyPayload(t, result.value),
        );
      }
      return result;
    },
    [updateTurn],
  );

  const loadThread = useCallback(async (requestedHead?: string | null) => {
    let head: string | null;
    if (requestedHead !== undefined) {
      head = requestedHead;
    } else if (!openedOnce.current) {
      head = chooseThreadOnOpen({
        localId: readStored(KEY_LATEST),
        server: serverLatestRef.current,
        newConversationPending: readSession(KEY_NEW) === '1',
        chosenPreviousId: readSession(KEY_CHOSEN),
      });
    } else {
      head = readStored(KEY_LATEST);
    }
    openedOnce.current = true;
    if (head) writeStored(KEY_LATEST, head);
    else if (requestedHead === null || serverLatestRef.current.known) writeStored(KEY_LATEST, null);
    const savedDraft = readStored(KEY_DRAFT);
    if (savedDraft) setDraftState((d) => (d === '' ? savedDraft : d));
    if (!head) {
      setTurns([]);
      setOlderCursor(null);
      setLoadingHistory(false);
      setHistoryFailed(false);
      return;
    }
    setLoadingHistory(true);
    const page = await readConversation(head, null);
    if (page.ok) {
      pagingHead.current = head;
      const loaded = page.value.items.map(itemToTurn).reverse();
      setTurns(loaded);
      setOlderCursor(page.value.nextCursor);
      setHistoryFailed(false);
      setBanner(null);
      // A send interrupted by closing the page: if the server recorded it, the kept text is
      // not offered again as a draft.
      const kept = readStored(KEY_DRAFT);
      const newest = [...loaded].reverse().find((t) => t.kind === 'ask' && t.message !== null);
      if (kept && newest?.message?.trim() === kept.trim()) {
        writeStored(KEY_DRAFT, null);
        setDraftState('');
      }
      loaded
        .filter((t) => isActive(t.phase) || t.phase === 'needs_approval')
        .forEach((t) => {
          if (t.requestId) void checkAgainRef.current(t.requestId);
        });
    } else if (page.reason === 'not_found') {
      // The thread is gone (retention or another account). Start fresh.
      writeStored(KEY_LATEST, null);
      pagingHead.current = null;
      setTurns([]);
      setOlderCursor(null);
      setHistoryFailed(false);
    } else {
      setHistoryFailed(true);
      setBanner(bannerForFailure(page) ?? 'history_unavailable');
    }
    setLoadingHistory(false);
  }, []);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [turns, loadingHistory]);

  const followApproval = useCallback(
    async (requestId: string) => {
      if (pollingPaused.current) return;
      stopFollow(requestId);
      const token = { cancelled: false };
      follows.current.set(requestId, token);
      while (!token.cancelled) {
        await sleep(5_000);
        if (token.cancelled) break;
        const result = await readState(requestId);
        if (token.cancelled) break;
        if (result.ok) {
          updateTurn(
            (t) => t.requestId === requestId,
            (t) => applyPayload(t, result.value),
          );
          if (result.value.status !== 'awaiting_approval') {
            if (!shouldStopPolling(result.value.status)) void follow(requestId);
            break;
          }
        } else if (result.reason === 'signed_out' || result.reason === 'not_found') break;
      }
    },
    [follow, stopFollow, updateTurn],
  );

  const checkAgain = useCallback(
    async (requestId: string) => {
      const result = await refreshOnce(requestId);
      if (result.ok && !shouldStopPolling(result.value.status)) void follow(requestId);
      else if (result.ok && phaseOf(result.value.status) === 'needs_approval') {
        // Approvals can be decided elsewhere (the phone); keep watching slowly.
        void followApproval(requestId);
      }
    },
    [follow, followApproval, refreshOnce],
  );

  useEffect(() => {
    checkAgainRef.current = checkAgain;
    loadThreadRef.current = loadThread;
  });

  useEffect(() => {
    void loadThreadRef.current();
    const tokens = follows.current;
    return () => {
      tokens.forEach((t) => {
        t.cancelled = true;
      });
      tokens.clear();
    };
  }, [loadThread]);

  // The server re-read the owner's latest thread (router.refresh). If the owner used
  // another thread last on another device, open that one instead.
  useEffect(() => {
    const previous = serverLatestRef.current;
    if (!openedOnce.current || previous === serverLatest) {
      serverLatestRef.current = serverLatest;
      return;
    }
    // A send in progress finishes first; this runs again when busy clears.
    if (busy) return;
    serverLatestRef.current = serverLatest;
    const openId = pagingHead.current ?? readStored(KEY_LATEST);
    const next = threadOnReturn({
      openId,
      server: serverLatest,
      newConversationPending: readSession(KEY_NEW) === '1',
      chosenPreviousId: readSession(KEY_CHOSEN),
    });
    if (next && next !== openId) {
      follows.current.forEach((t) => {
        t.cancelled = true;
      });
      follows.current.clear();
      stickToBottom.current = true;
      void loadThreadRef.current(next);
    }
  }, [serverLatest, busy]);

  // Coming back to the tab, or back online: reload failed history and re-check running turns.
  useEffect(() => {
    const resume = () => {
      if (serverLatestRef.current.known) router.refresh();
      if (historyFailed) {
        void loadThreadRef.current();
        return;
      }
      turnsRef.current
        .filter((t) => t.stillChecking || isActive(t.phase) || t.phase === 'needs_approval')
        .forEach((t) => {
          if (t.requestId && !follows.current.has(t.requestId))
            void checkAgainRef.current(t.requestId);
        });
    };
    const online = () => {
      setBanner((b) => (b === 'offline' ? null : b));
      resume();
    };
    const visible = () => {
      if (document.visibilityState === 'hidden') {
        pollingPaused.current = true;
        follows.current.forEach((token) => {
          token.cancelled = true;
        });
        follows.current.clear();
        return;
      }
      pollingPaused.current = false;
      resume();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [historyFailed, router]);

  const loadOlder = async () => {
    const head = pagingHead.current;
    if (!head || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    stickToBottom.current = false;
    const page = await readConversation(head, olderCursor);
    if (page.ok) {
      const older = page.value.items.map(itemToTurn).reverse();
      setTurns((current) => {
        const known = new Set(current.map((t) => t.requestId));
        return [...older.filter((t) => !known.has(t.requestId)), ...current];
      });
      setOlderCursor(page.value.nextCursor);
    } else {
      setBanner(bannerForFailure(page));
    }
    setLoadingOlder(false);
  };

  const submit = async (
    localKey: string,
    key: string,
    text: string,
    parent: string | null,
    pending: PendingAttachment[],
    alreadyUploaded: string[],
  ): Promise<void> => {
    const uploaded = [...alreadyUploaded];
    if (attachmentsEnabled && pending.length > 0) {
      for (let i = uploaded.length; i < pending.length; i += 1) {
        const item = pending[i];
        const up = await uploadAttachment(item.file);
        if (!up.ok || !up.value.attachmentId) {
          updateTurn(
            (t) => t.key === localKey,
            (t) => ({
              ...t,
              phase: 'not_sent',
              notice: noticeForFailure(
                up.ok ? { ok: false, status: 500, code: null, reason: 'http' } : up,
              ),
              uploadedAttachmentIds: uploaded,
            }),
          );
          writeStored(KEY_DRAFT, text);
          setBusy(false);
          setBanner(up.ok ? null : bannerForFailure(up));
          setAttachmentError(item.fileName);
          return;
        }
        uploaded.push(up.value.attachmentId);
      }
      updateTurn(
        (t) => t.key === localKey,
        (t) => ({ ...t, uploadedAttachmentIds: uploaded }),
      );
    }
    const sent = await sendAsk(key, text, parent, uploaded);
    if (sent.ok) {
      const id = sent.value.requestId;
      updateTurn(
        (t) => t.key === localKey,
        (t) => {
          const updated = applyPayload(t, sent.value);
          return {
            ...updated,
            key: id ?? t.key,
            idempotencyKey: null,
            pendingAttachments: [],
            uploadedAttachmentIds: [],
            attachments:
              pending.length === 0
                ? updated.attachments
                : [
                    ...pending.map((item, index) => ({
                      attachmentId: uploaded[index] ?? item.key,
                      fileName: item.fileName,
                      isImage: item.isImage,
                      fromAssistant: false,
                      available: true,
                    })),
                    ...updated.attachments.filter((a) => a.fromAssistant),
                  ],
          };
        },
      );
      if (id) {
        writeStored(KEY_LATEST, id);
        writeSession(KEY_NEW, null);
        writeSession(KEY_CHOSEN, null);
      }
      if (!pagingHead.current) pagingHead.current = id ?? null;
      setBusy(false);
      setBanner(null);
      writeStored(KEY_DRAFT, null);
      if (id && !shouldStopPolling(sent.value.status)) void follow(id);
    } else {
      // A request that may still have been recorded is retried with the same key, so it
      // cannot create a duplicate.
      updateTurn(
        (t) => t.key === localKey,
        (t) => ({ ...t, phase: 'not_sent', notice: noticeForFailure(sent) }),
      );
      writeStored(KEY_DRAFT, text);
      setBusy(false);
      setBanner(bannerForFailure(sent));
    }
  };

  const activeTurn = [...turns].reverse().find((t) => isActive(t.phase)) ?? null;
  const sendEnabled = canSend({ draft, busy, activeTurn, correctingKey });

  const send = async () => {
    if (!sendEnabled) return;
    const text = draft.trim();
    const correcting = correctingKey;
    const replaced = correcting ? activeTurn : null;
    const key = newKey('web-ask');
    const localKey = `local-${(localCounter.current += 1)}`;
    const parent = followUpParent(turns);
    const turn: ConversationTurn = {
      key: localKey,
      requestId: null,
      parentRequestId: parent,
      kind: 'ask',
      message: text,
      answer: null,
      phase: 'sending',
      createdAt: null,
      textRetained: true,
      notice: null,
      idempotencyKey: key,
      pendingApproval: null,
      stillChecking: false,
      executionAvailability: null,
      attachments: [],
      pendingAttachments: attachmentsEnabled ? pendingAttachments : [],
      uploadedAttachmentIds: [],
    };
    const picked = attachmentsEnabled ? pendingAttachments : [];
    stickToBottom.current = true;
    setTurns((current) => [...current, turn]);
    setDraftState('');
    setPendingAttachments([]);
    setAttachmentError(null);
    setCorrectingKey(null);
    setBusy(true);
    writeStored(KEY_DRAFT, text);
    if (replaced?.requestId) {
      stopFollow(replaced.requestId);
      await sendCancel(`web-cancel-${replaced.requestId}`, replaced.requestId);
      await refreshOnce(replaced.requestId);
    }
    await submit(localKey, key, text, parent, picked, []);
    composerRef.current?.focus();
  };

  const retry = async (turnKey: string) => {
    const turn = turnsRef.current.find((t) => t.key === turnKey);
    if (!turn || turn.phase !== 'not_sent' || busy || !turn.message) return;
    const key = turn.idempotencyKey ?? newKey('web-ask');
    updateTurn(
      (t) => t.key === turnKey,
      (t) => ({ ...t, phase: 'sending', notice: null }),
    );
    setBusy(true);
    await submit(
      turnKey,
      key,
      turn.message,
      turn.parentRequestId,
      turn.pendingAttachments,
      turn.uploadedAttachmentIds,
    );
  };

  const discardUnsent = (turnKey: string) => {
    const turn = turnsRef.current.find((t) => t.key === turnKey);
    if (!turn || turn.phase !== 'not_sent') return;
    setTurns((current) => current.filter((t) => t.key !== turnKey));
    setDraft(turn.message ?? '');
    if (turn.pendingAttachments.length > 0) setPendingAttachments(turn.pendingAttachments);
    composerRef.current?.focus();
  };

  const cancel = async (turnKey: string) => {
    const turn = turnsRef.current.find((t) => t.key === turnKey);
    const id = turn?.requestId;
    if (!id || busy) return;
    setBusy(true);
    updateTurn(
      (t) => t.key === turnKey,
      (t) => ({ ...t, notice: 'cancel_requested' }),
    );
    const result = await sendCancel(`web-cancel-${id}`, id);
    const notice =
      result.ok || isAlreadyTerminal(result)
        ? result.ok
          ? null
          : 'already_finished'
        : 'cancel_failed';
    stopFollow(id);
    await refreshOnce(id);
    updateTurn(
      (t) => t.requestId === id,
      (t) => ({ ...t, notice }),
    );
    setBusy(false);
    const after = turnsRef.current.find((t) => t.requestId === id);
    if (after && isActive(after.phase)) void follow(id);
  };

  const startCorrection = (turnKey: string) => {
    const turn = turnsRef.current.find((t) => t.key === turnKey);
    if (!turn?.message) return;
    setCorrectingKey(turnKey);
    setDraft(turn.message);
    composerRef.current?.focus();
  };

  const cancelCorrection = () => {
    setCorrectingKey(null);
    setDraft('');
  };

  const newConversation = () => {
    follows.current.forEach((t) => {
      t.cancelled = true;
    });
    follows.current.clear();
    pagingHead.current = null;
    writeStored(KEY_LATEST, null);
    writeStored(KEY_DRAFT, null);
    writeSession(KEY_NEW, '1');
    writeSession(KEY_CHOSEN, null);
    setTurns([]);
    setOlderCursor(null);
    setCorrectingKey(null);
    setDraftState('');
    setPendingAttachments([]);
    setAttachmentError(null);
    setBanner(null);
    setHistoryFailed(false);
    setBusy(false);
    setConversationsOpen(false);
    composerRef.current?.focus();
  };

  const openConversations = async () => {
    setConversationsOpen(true);
    setConversationsFailed(false);
    const result = await listConversations();
    if (result.ok) {
      setConversations(result.value.items);
    } else {
      setConversationsFailed(true);
      setBanner(bannerForFailure(result) ?? 'history_unavailable');
    }
  };

  const openPrevious = (requestId: string) => {
    follows.current.forEach((t) => {
      t.cancelled = true;
    });
    follows.current.clear();
    writeSession(KEY_NEW, null);
    writeSession(KEY_CHOSEN, requestId);
    writeStored(KEY_LATEST, requestId);
    setConversationsOpen(false);
    setCorrectingKey(null);
    stickToBottom.current = true;
    void loadThread(requestId);
  };

  const addFiles = (files: FileList | null) => {
    if (!attachmentsEnabled || !files) return;
    const next = [...pendingAttachments];
    for (const file of Array.from(files)) {
      if (next.length >= ATTACHMENTS_PER_TURN_MAX) {
        setAttachmentError(`You can attach at most ${ATTACHMENTS_PER_TURN_MAX} files.`);
        break;
      }
      const problem = attachmentPickError(file);
      if (problem) {
        setAttachmentError(problem);
        continue;
      }
      next.push({
        key: newKey('file'),
        file,
        fileName: file.name || 'attachment',
        isImage: file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(file.name),
      });
    }
    setPendingAttachments(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openTurnAttachment = async (attachmentId: string) => {
    const detail = await readAttachment(attachmentId);
    const url = detail.ok ? detail.value.downloadUrl : null;
    if (url && (url.startsWith('https://') || url.startsWith('http://'))) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!detail.ok) setBanner(bannerForFailure(detail));
  };

  const reject = async (turnKey: string) => {
    const turn = turnsRef.current.find((t) => t.key === turnKey);
    const approval = turn?.pendingApproval;
    if (!approval || busy) return;
    setBusy(true);
    const result = await rejectApproval(approval.approvalId, approval.actionHash);
    if (result.ok) {
      updateTurn(
        (t) => t.key === turnKey,
        (t) => ({ ...applyPayload(t, result.value), notice: null }),
      );
      const id = result.value.requestId;
      if (id && !shouldStopPolling(result.value.status)) void follow(id);
    } else {
      updateTurn(
        (t) => t.key === turnKey,
        (t) => ({ ...t, notice: 'approval_failed' }),
      );
      setBanner(bannerForFailure(result));
      if (turn?.requestId) void refreshOnce(turn.requestId);
    }
    setBusy(false);
  };

  const cycleTheme = () => {
    const next: Theme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
    writeStored(KEY_THEME, next === 'system' ? null : next);
    themeListeners.forEach((l) => l());
  };

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const subtitle =
    banner === 'offline'
      ? 'Offline'
      : activeTurn?.phase === 'sending'
        ? 'Sending…'
        : activeTurn?.executionAvailability
          ? activeTurn.executionAvailability.title
          : activeTurn
            ? 'Working on it…'
            : turns.some((t) => t.phase === 'needs_approval')
              ? 'Needs your approval'
              : null;

  const lastOwnerKey =
    [...turns].reverse().find((t) => t.kind === 'ask' && t.message !== null)?.key ?? null;

  return (
    <div className={styles.shell} data-theme={theme === 'system' ? undefined : theme}>
      <a href="#core-thread" className={styles.skipLink}>
        Skip to conversation
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div>
            <h1 className={styles.title}>Rocket</h1>
            {subtitle ? (
              <p className={styles.subtitle} aria-live="polite">
                {subtitle}
              </p>
            ) : null}
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => void openConversations()}
              aria-label="Conversations"
              title="Conversations"
            >
              Conversations
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={newConversation}
              aria-label="New conversation"
              title="New conversation"
            >
              <span aria-hidden="true">+</span>
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={cycleTheme}
              aria-label={`Theme: ${theme}. Change theme`}
              title={`Theme: ${theme}`}
            >
              <span aria-hidden="true">
                {theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐'}
              </span>
            </button>
            <form method="post" action="/core/auth/sign-out">
              <button type="submit" className={styles.textButton}>
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>

      {banner ? (
        <div className={styles.banner} role="status">
          <span>{BANNER_TEXT[banner]}</span>
          {banner === 'history_unavailable' || banner === 'offline' ? (
            <button type="button" className={styles.textButton} onClick={() => void loadThread()}>
              Try again
            </button>
          ) : null}
          {banner === 'signed_out' ? (
            <a href="/core/login?next=%2Fcore" className={styles.textButton}>
              Sign in
            </a>
          ) : null}
          <button
            type="button"
            className={styles.textButton}
            onClick={() => setBanner(null)}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      ) : null}

      {conversationsOpen ? (
        <div className={styles.conversationSheet} role="dialog" aria-label="Conversations">
          <div className={styles.conversationSheetInner}>
            <div className={styles.conversationSheetHeader}>
              <h2>Conversations</h2>
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setConversationsOpen(false)}
              >
                Close
              </button>
            </div>
            {conversationsFailed ? (
              <p>Couldn’t load conversations. Try again.</p>
            ) : conversations.length === 0 ? (
              <p>No earlier conversations yet.</p>
            ) : (
              <ul className={styles.conversationList}>
                {conversations.map((item) => (
                  <li key={item.requestId}>
                    <button
                      type="button"
                      className={styles.conversationItem}
                      onClick={() => openPrevious(item.requestId)}
                    >
                      <span className={styles.conversationPreview}>
                        {item.preview ??
                          (item.textRetained ? 'Conversation' : 'Earlier conversation')}
                      </span>
                      <span className={styles.conversationWhen}>
                        {new Date(item.updatedAt).toLocaleString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      <main
        id="core-thread"
        className={styles.thread}
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className={styles.threadInner}>
          {turns.length === 0 && historyFailed ? (
            <div className={styles.empty}>
              <h2>Couldn’t load this conversation</h2>
              <p>Your messages are safe on the server. Check your connection and try again.</p>
              <button type="button" className={styles.textButton} onClick={() => void loadThread()}>
                Try again
              </button>
            </div>
          ) : turns.length === 0 ? (
            <div className={styles.empty}>
              {loadingHistory ? (
                <p role="status">Loading conversation…</p>
              ) : (
                <>
                  <h2>What can I help with?</h2>
                  <p>
                    Ask a question, draft something, or follow up on earlier work. Anything that
                    acts outside Rocket asks for your approval first.
                  </p>
                </>
              )}
            </div>
          ) : (
            <ol className={styles.turnList} aria-label="Conversation">
              {olderCursor ? (
                <li className={styles.older}>
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => void loadOlder()}
                    disabled={loadingOlder}
                  >
                    Earlier messages
                  </button>
                </li>
              ) : null}
              {turns.map((turn) => (
                <li key={turn.key} className={styles.turn}>
                  <TurnView
                    turn={turn}
                    busy={busy}
                    isLatestOwnerTurn={turn.key === lastOwnerKey}
                    onRetry={retry}
                    onDiscard={discardUnsent}
                    onCorrect={startCorrection}
                    onCancel={cancel}
                    onCheckAgain={checkAgain}
                    onReject={reject}
                    onOpenAttachment={openTurnAttachment}
                  />
                </li>
              ))}
            </ol>
          )}
        </div>
      </main>

      <form className={styles.composer} onSubmit={onSubmit}>
        <div className={styles.composerInner}>
          {correctingKey ? (
            <div className={styles.composerNote}>
              <span>
                {activeTurn
                  ? 'Correcting your last message. Sending cancels the running request first.'
                  : 'Editing your last message. Sending makes it a correction.'}
              </span>
              <button type="button" className={styles.textButton} onClick={cancelCorrection}>
                Cancel
              </button>
            </div>
          ) : activeTurn ? (
            <p className={styles.composerNote}>
              Rocket is on your last message. Cancel it or edit it to change course.
            </p>
          ) : null}
          {attachmentsEnabled && pendingAttachments.length > 0 ? (
            <ul className={styles.pendingAttachments} aria-label="Attachments to send">
              {pendingAttachments.map((item) => (
                <li key={item.key}>
                  <span>
                    {item.isImage ? 'Photo' : 'Document'} · {item.fileName}
                  </span>
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() =>
                      setPendingAttachments((current) =>
                        current.filter((attachment) => attachment.key !== item.key),
                      )
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {attachmentError ? (
            <p className={styles.attachmentError} role="status">
              {attachmentError}
            </p>
          ) : null}
          <div className={styles.composerRow}>
            {attachmentsEnabled ? (
              <>
                <input
                  ref={fileInputRef}
                  className={styles.srOnly}
                  type="file"
                  accept={ATTACHMENT_ACCEPT}
                  multiple
                  onChange={(event) => addFiles(event.target.files)}
                />
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach photo or document"
                  title="Attach photo or document"
                >
                  <span aria-hidden="true">+</span>
                </button>
              </>
            ) : null}
            <label htmlFor="core-composer" className={styles.srOnly}>
              Message Rocket
            </label>
            <textarea
              id="core-composer"
              ref={composerRef}
              className={styles.input}
              placeholder="Message Rocket"
              value={draft}
              rows={1}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onComposerKey}
              aria-describedby={draft.length > 1_500 ? 'core-counter' : undefined}
            />
            <button
              type="submit"
              className={styles.sendButton}
              disabled={!sendEnabled}
              aria-label="Send"
            >
              <span aria-hidden="true">➤</span>
            </button>
          </div>
          {draft.length > 1_500 ? (
            <p
              id="core-counter"
              className={draft.length > MESSAGE_MAX ? styles.counterOver : styles.counter}
            >
              {draft.length} / {MESSAGE_MAX}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function StatusLine({ text, progress }: { text: string; progress: boolean }) {
  return (
    <p className={styles.status} role="status">
      {progress ? <span className={styles.spinner} aria-hidden="true" /> : null}
      {text}
    </p>
  );
}

function TurnView(props: {
  turn: ConversationTurn;
  busy: boolean;
  isLatestOwnerTurn: boolean;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onCorrect: (key: string) => void;
  onCancel: (key: string) => void;
  onCheckAgain: (requestId: string) => void;
  onReject: (key: string) => void;
  onOpenAttachment: (attachmentId: string) => void;
}) {
  const { turn, busy } = props;
  if (turn.kind === 'cancel') {
    return <p className={styles.systemLine}>You cancelled a request.</p>;
  }
  if (!turn.textRetained) {
    return (
      <p className={styles.systemLine}>
        This turn is past the 90-day retention period, so its text is no longer kept.
      </p>
    );
  }
  const ownerText =
    turn.message ?? (turn.kind === 'objective' ? 'Objective run' : 'Earlier request');
  const canCorrect =
    props.isLatestOwnerTurn &&
    turn.message !== null &&
    turn.kind === 'ask' &&
    turn.phase !== 'sending' &&
    turn.phase !== 'needs_approval' &&
    !busy;

  return (
    <>
      <div className={styles.ownerRow}>
        <div className={styles.ownerBubble}>
          <span className={styles.srOnly}>You said: </span>
          {ownerText}
          {turn.attachments.some((a) => !a.fromAssistant) ? (
            <ul className={styles.turnAttachments}>
              {turn.attachments
                .filter((a) => !a.fromAssistant)
                .map((attachment) => (
                  <li key={attachment.attachmentId}>
                    <button
                      type="button"
                      className={styles.textButton}
                      disabled={!attachment.available}
                      onClick={() => props.onOpenAttachment(attachment.attachmentId)}
                    >
                      {attachment.isImage ? 'Photo' : 'Document'} · {attachment.fileName}
                    </button>
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
        {turn.phase === 'not_sent' ? (
          <div className={styles.ownerActions}>
            <span className={styles.notSent} role="status">
              {turn.notice ? NOTICE_TEXT[turn.notice] : 'Not sent.'}
            </span>
            <button
              type="button"
              className={styles.textButton}
              disabled={busy}
              onClick={() => props.onRetry(turn.key)}
            >
              Retry
            </button>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => props.onDiscard(turn.key)}
            >
              Edit
            </button>
          </div>
        ) : canCorrect ? (
          <button
            type="button"
            className={styles.textButton}
            onClick={() => props.onCorrect(turn.key)}
          >
            Edit
          </button>
        ) : null}
      </div>

      {turn.phase !== 'not_sent' ? (
        <div className={styles.assistant}>
          {turn.phase === 'sending' ? <StatusLine text="Sending…" progress /> : null}
          {turn.phase === 'queued' || turn.phase === 'working' ? (
            <div className={styles.progressRow}>
              <StatusLine
                text={
                  turn.executionAvailability
                    ? turn.executionAvailability.title
                    : turn.phase === 'queued'
                      ? 'Got it. Starting…'
                      : 'Working on it…'
                }
                progress={!turn.stillChecking}
              />
              {turn.executionAvailability ? (
                <p className={styles.waitingDetail}>{turn.executionAvailability.detail}</p>
              ) : null}
              {turn.stillChecking ? (
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => turn.requestId && props.onCheckAgain(turn.requestId)}
                >
                  Check again
                </button>
              ) : null}
              <button
                type="button"
                className={styles.textButton}
                disabled={busy || !turn.requestId}
                onClick={() => props.onCancel(turn.key)}
              >
                Cancel
              </button>
            </div>
          ) : null}
          {turn.phase === 'needs_approval' ? (
            <ApprovalCard turn={turn} busy={busy} onReject={props.onReject} />
          ) : null}
          {turn.phase === 'answered' ? (
            turn.hasEmailDraft && turn.requestId ? (
              <EmailDraftCard requestId={turn.requestId} fallback={turn.answer ?? ''} />
            ) : turn.answer && turn.answer.trim() !== '' ? (
              <RichAnswer text={turn.answer} />
            ) : (
              <StatusLine text="Done." progress={false} />
            )
          ) : null}
          {turn.phase === 'failed' ? (
            <>
              <StatusLine text="I couldn’t finish that." progress={false} />
              {turn.message ? (
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={busy}
                  onClick={() => props.onCorrect(turn.key)}
                >
                  Try again
                </button>
              ) : null}
            </>
          ) : null}
          {turn.phase === 'cancelled' ? <StatusLine text="Cancelled." progress={false} /> : null}
          {turn.phase === 'uncertain' ? (
            <StatusLine text="Outcome uncertain. External action unknown." progress={false} />
          ) : null}
          {turn.attachments
            .filter((a) => a.fromAssistant)
            .map((attachment) => (
              <AssistantAttachment
                key={attachment.attachmentId}
                attachment={attachment}
                onOpen={props.onOpenAttachment}
              />
            ))}
          {turn.notice ? <p className={styles.notice}>{NOTICE_TEXT[turn.notice]}</p> : null}
        </div>
      ) : null}
    </>
  );
}

/** Fresh private link on mount. Only browser screenshots are rendered inline. */
function AssistantAttachment({
  attachment,
  onOpen,
}: {
  attachment: TurnAttachment;
  onOpen: (attachmentId: string) => void;
}) {
  const inline =
    attachment.available && attachment.isImage && attachment.producer === 'browser-screenshot';
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!inline) return;
    let cancelled = false;
    void readAttachment(attachment.attachmentId).then((detail) => {
      if (
        !cancelled &&
        detail.ok &&
        detail.value.available !== false &&
        detail.value.downloadUrl?.startsWith('https://')
      ) {
        setUrl(detail.value.downloadUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [inline, attachment.attachmentId]);
  if (inline && url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- private short-lived signed link, no image optimizer
      <img
        src={url}
        alt="Browser screenshot"
        className={styles.browserScreenshot}
        referrerPolicy="no-referrer"
        onError={() => setUrl(null)}
      />
    );
  }
  return (
    <button
      type="button"
      className={styles.textButton}
      disabled={!attachment.available}
      onClick={() => onOpen(attachment.attachmentId)}
    >
      {attachment.isImage ? 'Photo' : 'Document'} · {attachment.fileName}
    </button>
  );
}

/**
 * Inline approval. Rejecting works from the web. Confirming needs the owner's signature from
 * the enrolled phone key, which a browser session does not hold, so the card says where to
 * approve instead of offering a confirm the server would refuse.
 */
function ApprovalCard({
  turn,
  busy,
  onReject,
}: {
  turn: ConversationTurn;
  busy: boolean;
  onReject: (key: string) => void;
}) {
  const approval = turn.pendingApproval;
  return (
    <section className={styles.approval} aria-label="Needs your approval">
      <p className={styles.approvalTitle}>Needs your approval</p>
      {approval?.summary ? <p className={styles.answerText}>{approval.summary}</p> : null}
      {!approval ? <StatusLine text="Checking the approval…" progress /> : null}
      <p className={styles.notice}>
        To approve, use the Rocket app on your phone, which signs with your owner key. You can
        reject it here.
      </p>
      {approval ? (
        <button
          type="button"
          className={styles.textButton}
          disabled={busy}
          onClick={() => onReject(turn.key)}
        >
          Reject
        </button>
      ) : null}
    </section>
  );
}
