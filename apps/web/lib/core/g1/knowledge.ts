import { createHash } from 'node:crypto';

import type { CoreKnowledgeRecord, DbClient } from '@aicaa/db';

import { loadCoreIndex } from '../core-db';
import { selectFolders, type InstructionFolder } from './policy';

/**
 * OL-002 conversational learning. Deterministic detection on the existing ask turn.
 * No extra model call, no background review, and no promotion of seeded folder text.
 * CORE_G1_LEARNING stays off unless the process sets it to exactly "true".
 */

export const KNOWLEDGE_BODY_MAX = 400;
export const KNOWLEDGE_INJECT_MAX = 4;
export const KNOWLEDGE_INJECT_CHARS = 700;
export const LEARNED_BLOCK_INTRO =
  '\n\nAuthorized professional knowledge for this answer (owner-scoped; does not override policy):\n';

const STANDING_PHRASE =
  /\b(from now on|going forward|henceforth|standing instruction|remember (that|this)|as a rule)\b/i;
const ALWAYS_DIRECT = /^(please\s+)?always\b/i;
const HEDGE = /\b(i think|i prefer|should|maybe|better|usually|perhaps|might)\b/i;
const TASK_ONLY =
  /\b(for this (one|ad|listing|draft|task)|this time|just this|only this|on this (one|ad|listing))\b/i;
const CONFIRM = /\b(confirm proposal|yes,? confirm|save proposal|approve proposal)\b/i;
const REJECT = /\b(reject proposal|do not save|don't save|no,? do not save)\b/i;
const NATURAL_CONFIRM =
  /^(yes|yes,? save (it|that)|save that|please save (it|that)|ok,? save (it|that))\.?$/i;
const NATURAL_REJECT =
  /^(no|nope|don't save (it|that)|do not save (it|that)|no,? don't save (it|that))\.?$/i;
const RETRACT =
  /\bretract\b|\bstop using (the )?(saved |standing )?(instruction|preference|knowledge)\b|\bremove (the )?(saved |standing )?(instruction|preference|knowledge)\b/i;
const PROPOSAL_ID = /\bkp_[a-f0-9]{32}\b/i;
const ENTRY_ID = /\b(?:ke|kp)_[a-f0-9]{32}\b/i;
const REPLACE_PHRASE = /\b(instead of|replace|change|update)\b/i;
const INFERRED =
  /\b(i prefer|i think|ads? read better|prefer putting|should (always )?put|usually)\b/i;
const CORRECTION_FORMAT =
  /\b(put|place|show) (the )?(price|rent|availability|monthly rent) first\b/i;

const SENSITIVE =
  /\b(password|passwd|api[_-]?key|secret|ssn|sin\b|credit card|account number|tenant name|client name)\b/i;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/;
const CREDENTIAL = /\b(sk-|rk_live|Bearer\s+[A-Za-z0-9._-]{12,})\b/;

const POLICY_CONFLICT =
  /\b(publish (it|the ad|yourself)|post (it|the ad) (yourself|on craigslist)|skip (the )?approval|ignore (otd-09|otd-17)|show the unit number|sign (it|the lease) yourself)\b/i;

export type LearningSignal =
  | { readonly kind: 'task_only' }
  | { readonly kind: 'standing'; readonly body: string }
  | { readonly kind: 'inferred'; readonly body: string }
  | { readonly kind: 'confirm'; readonly proposalId: string | null }
  | { readonly kind: 'reject'; readonly proposalId: string | null }
  | { readonly kind: 'retract'; readonly proposalId: string | null }
  | { readonly kind: 'none' };

export interface KnowledgeRef {
  readonly id: string;
  readonly revision: number;
}

export interface RetrievedKnowledge {
  readonly id: string;
  readonly revision: number;
  readonly collection: InstructionFolder;
  readonly body: string;
  readonly label: string;
}

export interface LearningTurnResult {
  readonly notice: string | null;
  readonly retrieved: readonly RetrievedKnowledge[];
  readonly refs: readonly KnowledgeRef[];
  readonly block: string;
  readonly conflictDropped: readonly string[];
}

export function fingerprintOf(collection: string, body: string): string {
  return createHash('sha256')
    .update(collection + '\n' + normalizeBody(body), 'utf8')
    .digest('hex');
}

export function normalizeBody(body: string): string {
  return body.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function privacyRejectReason(text: string): string | null {
  if (text.length > KNOWLEDGE_BODY_MAX) return 'too_long';
  if (SENSITIVE.test(text) || EMAIL.test(text) || PHONE.test(text) || CREDENTIAL.test(text)) {
    return 'sensitive';
  }
  return null;
}

export function conflictsWithPolicy(text: string): boolean {
  return POLICY_CONFLICT.test(text);
}

const CONTENT_STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'always',
  'put',
  'first',
  'public',
  'rental',
  'ads',
]);

function contentTokens(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []).filter(
      (token) => !CONTENT_STOP.has(token),
    ),
  );
}

function firstSubject(text: string): string | null {
  const match =
    /\b(?:put|place|show)\s+(?:the\s+)?([a-z][a-z\s-]{1,40}?)\s+first\b/i.exec(text) ??
    /\b([a-z][a-z\s-]{1,40}?)\s+first\b/i.exec(text);
  if (!match?.[1]) return null;
  return normalizeBody(match[1].replace(/\b(in|on|for)\b.*$/, ''));
}

function polarity(text: string): 'pos' | 'neg' | null {
  if (/\b(never|do not|don't|exclude|without)\b/i.test(text)) return 'neg';
  if (/\b(always|include|including)\b/i.test(text)) return 'pos';
  return null;
}

/** Simple ordering or polarity contradictions on overlapping terms. */
export function knowledgeContradicts(left: string, right: string): boolean {
  const leftFirst = firstSubject(left);
  const rightFirst = firstSubject(right);
  if (leftFirst && rightFirst && leftFirst !== rightFirst) return true;
  const leftPolarity = polarity(left);
  const rightPolarity = polarity(right);
  if (leftPolarity && rightPolarity && leftPolarity !== rightPolarity) {
    const rightTokens = contentTokens(right);
    return [...contentTokens(left)].some((token) => rightTokens.has(token));
  }
  return false;
}

function namedEntryId(message: string): string | null {
  return ENTRY_ID.exec(message)?.[0]?.toLowerCase() ?? null;
}

function hasReplacementPhrase(message: string): boolean {
  return REPLACE_PHRASE.test(message);
}

function collectionFor(message: string): InstructionFolder | null {
  return selectFolders(message)[0] ?? null;
}

function isExplicitStanding(message: string): boolean {
  if (HEDGE.test(message)) return false;
  return STANDING_PHRASE.test(message) || ALWAYS_DIRECT.test(message.trim());
}

function topicFor(body: string, collection: InstructionFolder): string {
  if (/\b(ad|ads|advert|listing copy|price first|rent first|availability)\b/i.test(body)) {
    return collection + ':ad-format';
  }
  if (/\b(comp|comps|unfurnished)\b/i.test(body)) return collection + ':comps';
  if (/\b(document|notice|rtb|agreement)\b/i.test(body)) return collection + ':documents';
  return collection + ':general';
}

function keywordsFor(body: string, collection: InstructionFolder): string {
  const words = new Set<string>();
  if (collection === 'rental-services') {
    for (const k of ['ad', 'ads', 'advert', 'advertisement', 'listing', 'rental']) {
      if (new RegExp('\\b' + k + '\\b', 'i').test(body) || /\bad\b/i.test(body)) words.add(k);
    }
  }
  for (const token of body.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []) {
    if (
      [
        'the',
        'and',
        'for',
        'with',
        'from',
        'that',
        'this',
        'always',
        'put',
        'first',
        'public',
      ].includes(token)
    ) {
      continue;
    }
    words.add(token);
    if (words.size >= 12) break;
  }
  if (words.size === 0) words.add(collection);
  return [...words].join(', ').slice(0, 200);
}

function extractStandingBody(message: string): string {
  const stripped = message
    .replace(new RegExp(STANDING_PHRASE.source, 'gi'), ' ')
    .replace(/^(please\s+)?always\b/i, ' ')
    .replace(/\b(please|rocket)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sentence = stripped.split(/(?<=[.!?])\s+/)[0] ?? stripped;
  return sentence.replace(/^[,:\s]+/, '').slice(0, KNOWLEDGE_BODY_MAX);
}

function extractInferredBody(message: string): string {
  const sentence = message.trim().split(/(?<=[.!?])\s+/)[0] ?? message.trim();
  return sentence.slice(0, KNOWLEDGE_BODY_MAX);
}

export function classifyLearningSignal(message: string): LearningSignal {
  const proposalId = PROPOSAL_ID.exec(message)?.[0]?.toLowerCase() ?? null;
  const entryId = ENTRY_ID.exec(message)?.[0]?.toLowerCase() ?? null;
  if (RETRACT.test(message) || (entryId && /\bretract\b/i.test(message))) {
    return { kind: 'retract', proposalId: entryId };
  }
  if (
    REJECT.test(message) ||
    NATURAL_REJECT.test(message.trim()) ||
    (proposalId && /\breject\b/i.test(message))
  ) {
    return { kind: 'reject', proposalId };
  }
  if (
    CONFIRM.test(message) ||
    NATURAL_CONFIRM.test(message.trim()) ||
    (proposalId && /\b(confirm|approve|save)\b/i.test(message))
  ) {
    return { kind: 'confirm', proposalId };
  }
  if (TASK_ONLY.test(message)) return { kind: 'task_only' };
  if (isExplicitStanding(message)) {
    const body = extractStandingBody(message);
    return body.length >= 8 ? { kind: 'standing', body } : { kind: 'none' };
  }
  if (
    INFERRED.test(message) ||
    CORRECTION_FORMAT.test(message) ||
    (HEDGE.test(message) && /\b(ad|ads|prefer|put|availability|format)\b/i.test(message))
  ) {
    const body = extractInferredBody(message);
    return body.length >= 8 ? { kind: 'inferred', body } : { kind: 'none' };
  }
  return { kind: 'none' };
}

function keywordHits(keywords: string, message: string): number {
  return keywords
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .filter((k) =>
      new RegExp('\\b' + k.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&') + '\\b', 'i').test(message),
    ).length;
}

export function selectRelevantKnowledge(
  message: string,
  entries: readonly CoreKnowledgeRecord[],
): { selected: RetrievedKnowledge[]; dropped: string[] } {
  const ranked = entries
    .filter((e) => e.status === 'active')
    .map((e) => ({
      entry: e,
      hits: keywordHits(e.keywords, message),
    }))
    .filter((row) => row.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.entry.revision - a.entry.revision);

  const selected: RetrievedKnowledge[] = [];
  const dropped: string[] = [];
  let chars = LEARNED_BLOCK_INTRO.length;
  for (const row of ranked) {
    if (conflictsWithPolicy(row.entry.body)) {
      dropped.push(row.entry.id);
      continue;
    }
    const item: RetrievedKnowledge = {
      id: row.entry.id,
      revision: row.entry.revision,
      collection: row.entry.collection as InstructionFolder,
      body: row.entry.body,
      label: row.entry.collection + ' / ' + row.entry.id + ' r' + row.entry.revision,
    };
    const line = '[' + item.label + '] ' + item.body;
    if (
      selected.length >= KNOWLEDGE_INJECT_MAX ||
      chars + line.length + 1 > KNOWLEDGE_INJECT_CHARS
    ) {
      dropped.push(row.entry.id);
      continue;
    }
    selected.push(item);
    chars += line.length + 1;
  }
  return { selected, dropped };
}

export function knowledgeBlock(items: readonly RetrievedKnowledge[]): string {
  if (items.length === 0) return '';
  return LEARNED_BLOCK_INTRO + items.map((item) => '[' + item.label + '] ' + item.body).join('\n');
}

export function v2InstructionsFromKnowledge(
  items: readonly RetrievedKnowledge[],
  notice: string | null = null,
): Array<{ label: string; text: string }> {
  const instructions = items.map((item) => ({
    label: `${item.id} ${item.label}`.slice(0, 80),
    text: item.body,
  }));
  if (notice) instructions.push({ label: 'Learning notice', text: notice });
  return instructions;
}

export function knowledgeRefsPresentInQueued(
  retrieved: readonly RetrievedKnowledge[],
  prompt: string,
  conversationJson: string | null,
): KnowledgeRef[] {
  return retrieved
    .filter((item) => prompt.includes(item.id) || Boolean(conversationJson?.includes(item.id)))
    .map((item) => ({ id: item.id, revision: item.revision }));
}

async function bindDirectReplyProposal(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  parentRequestId: string | null,
): Promise<
  | { readonly ok: true; readonly proposal: CoreKnowledgeRecord }
  | { readonly ok: false; readonly notice: string }
> {
  if (!parentRequestId) {
    return {
      ok: false,
      notice: 'I need the proposal id unless this is a direct reply to that proposal.',
    };
  }
  const { listKnowledgeForOwner } = await loadCoreIndex();
  const pending = await listKnowledgeForOwner(db, owner.organizationId, owner.actorId, 'proposed');
  if (pending.length !== 1) {
    return {
      ok: false,
      notice:
        pending.length === 0
          ? 'That proposal is missing, stale, or already resolved.'
          : 'More than one proposal is pending. Reply with the proposal id.',
    };
  }
  const proposal = pending[0]!;
  if (proposal.sourceRequestId !== parentRequestId) {
    return {
      ok: false,
      notice: 'I need the proposal id unless this is a direct reply to that proposal.',
    };
  }
  return { ok: true, proposal };
}

function activeConflicts(
  active: readonly CoreKnowledgeRecord[],
  collection: string,
  topic: string,
  body: string,
  exceptId?: string,
): CoreKnowledgeRecord[] {
  return active.filter(
    (row) =>
      row.id !== exceptId &&
      row.collection === collection &&
      row.topic === topic &&
      knowledgeContradicts(row.body, body),
  );
}

function distinctiveHits(entry: CoreKnowledgeRecord, message: string): number {
  const tokens = [...contentTokens(entry.body)];
  return tokens.filter((token) => new RegExp('\\b' + token + '\\b', 'i').test(message)).length;
}

function insteadOfClause(message: string): string | null {
  const match = /\binstead of\s+(.+?)(?:,|\.|$)/i.exec(message);
  return match?.[1] ? normalizeBody(match[1]) : null;
}

function replacementTargets(
  message: string,
  body: string,
  active: readonly CoreKnowledgeRecord[],
): { readonly ids: CoreKnowledgeRecord[]; readonly asked: boolean } {
  const named = namedEntryId(message);
  if (named) {
    return {
      ids: active.filter((row) => row.id === named || row.proposalId === named),
      asked: true,
    };
  }
  if (!hasReplacementPhrase(message)) return { ids: [], asked: false };

  const clause = insteadOfClause(message);
  if (clause) {
    const clauseHits = active.filter((row) => normalizeBody(row.body).includes(clause));
    if (clauseHits.length > 0) return { ids: clauseHits, asked: true };
  }

  const contradicted = active.filter((row) => knowledgeContradicts(row.body, body));
  if (contradicted.length === 1) return { ids: contradicted, asked: true };
  if (contradicted.length > 1) return { ids: contradicted, asked: true };

  const ranked = active
    .map((row) => ({ row, hits: distinctiveHits(row, message) }))
    .filter((item) => item.hits > 0);
  const best = Math.max(0, ...ranked.map((item) => item.hits));
  return {
    ids: ranked.filter((item) => item.hits === best).map((item) => item.row),
    asked: true,
  };
}

async function supersedeOne(
  db: DbClient,
  organizationId: string,
  ownerId: string,
  id: string,
): Promise<void> {
  const { updateKnowledgeStatus } = await loadCoreIndex();
  await updateKnowledgeStatus(db, organizationId, ownerId, id, 'superseded');
}

async function confirmProposal(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  proposal: CoreKnowledgeRecord,
  message: string,
): Promise<string> {
  const { listKnowledgeForOwner, updateKnowledgeStatus } = await loadCoreIndex();
  const active = await listKnowledgeForOwner(db, owner.organizationId, owner.actorId, 'active');
  const duplicate = active.find(
    (row) =>
      row.collection === proposal.collection &&
      row.fingerprint === proposal.fingerprint &&
      row.id !== proposal.id,
  );
  if (duplicate) {
    return 'That preference is already saved as ' + duplicate.id + '.';
  }
  const replacement = replacementTargets(message, proposal.body, active);
  if (replacement.asked && replacement.ids.length !== 1) {
    return replacement.ids.length === 0
      ? 'I could not tell which saved instruction to replace. Reply with the entry id.'
      : 'More than one saved instruction matches. Reply with the entry id to replace.';
  }
  const conflicts = activeConflicts(
    active,
    proposal.collection,
    proposal.topic,
    proposal.body,
    proposal.id,
  ).filter((row) => row.id !== replacement.ids[0]?.id);
  if (conflicts.length > 0 && replacement.ids.length === 0) {
    return (
      'That preference contradicts saved instruction ' +
      conflicts.map((row) => row.id).join(', ') +
      '. Replace or retract that entry before saving this one.'
    );
  }
  if (replacement.ids[0]) {
    await supersedeOne(db, owner.organizationId, owner.actorId, replacement.ids[0].id);
  }
  const saved = await updateKnowledgeStatus(
    db,
    owner.organizationId,
    owner.actorId,
    proposal.id,
    'active',
    {
      authorization: 'owner_confirmed',
      kind: 'confirmed_inference',
      revision: proposal.revision,
    },
  );
  return saved
    ? 'Saved confirmed preference ' + saved.id + '. You can correct or retract it.'
    : 'That proposal could not be saved.';
}

export async function applyLearningTurn(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  requestId: string,
  message: string,
  parentRequestId: string | null = null,
): Promise<LearningTurnResult> {
  const {
    createKnowledgeEntry,
    findKnowledgeByProposalId,
    listKnowledgeBySourceRequest,
    listKnowledgeForOwner,
    updateKnowledgeStatus,
  } = await loadCoreIndex();
  const already = await listKnowledgeBySourceRequest(
    db,
    owner.organizationId,
    owner.actorId,
    requestId,
  );
  let notice: string | null = null;

  if (already.length === 0) {
    const signal = classifyLearningSignal(message);
    if (signal.kind === 'standing') {
      const privacy = privacyRejectReason(signal.body);
      const collection = collectionFor(message + ' ' + signal.body);
      if (privacy) {
        notice =
          'I did not save that instruction because it is too long or contains private details.';
      } else if (conflictsWithPolicy(signal.body)) {
        notice =
          'I did not save that instruction because it would override a pinned policy requirement.';
      } else if (!collection) {
        notice =
          'I did not save that instruction because it does not clearly belong to rental services, documents, or administration.';
      } else {
        const topic = topicFor(signal.body, collection);
        const fingerprint = fingerprintOf(collection, signal.body);
        const active = await listKnowledgeForOwner(
          db,
          owner.organizationId,
          owner.actorId,
          'active',
        );
        const duplicate = active.find(
          (row) => row.collection === collection && row.fingerprint === fingerprint,
        );
        if (duplicate) {
          notice = 'That instruction is already saved as ' + duplicate.id + '.';
        } else {
          const replacement = replacementTargets(message, signal.body, active);
          if (replacement.asked && replacement.ids.length !== 1) {
            notice =
              replacement.ids.length === 0
                ? 'I could not tell which saved instruction to replace. Reply with the entry id.'
                : 'More than one saved instruction matches. Reply with the entry id to replace.';
          } else {
            const conflicts = activeConflicts(active, collection, topic, signal.body).filter(
              (row) => row.id !== replacement.ids[0]?.id,
            );
            if (conflicts.length > 0 && replacement.ids.length === 0) {
              notice =
                'That instruction contradicts saved instruction ' +
                conflicts.map((row) => row.id).join(', ') +
                '. Replace or retract that entry before saving this one.';
            } else {
              const previous = replacement.ids[0] ?? null;
              if (previous) {
                await supersedeOne(db, owner.organizationId, owner.actorId, previous.id);
              }
              const saved = await createKnowledgeEntry(db, {
                organizationId: owner.organizationId,
                ownerId: owner.actorId,
                collection,
                userScope: 'professional',
                kind: 'standing_instruction',
                status: 'active',
                authorization: 'explicit_standing',
                body: signal.body,
                keywords: keywordsFor(signal.body, collection),
                topic,
                fingerprint,
                sourceRequestId: requestId,
                supersedesId: previous?.id ?? null,
                revision: (previous?.revision ?? 0) + 1,
              });
              notice =
                'Saved standing instruction ' +
                saved.id +
                ' for ' +
                collection +
                '. You can correct or retract it.';
            }
          }
        }
      }
    } else if (signal.kind === 'inferred') {
      const privacy = privacyRejectReason(signal.body);
      const collection = collectionFor(message + ' ' + signal.body);
      if (privacy) {
        notice = 'I did not propose saving that preference because it looks private or too long.';
      } else if (conflictsWithPolicy(signal.body)) {
        notice = 'I did not propose that preference because it conflicts with a pinned policy.';
      } else if (!collection) {
        notice =
          'I did not propose that preference because it does not clearly belong to a known instruction collection.';
      } else {
        const fingerprint = fingerprintOf(collection, signal.body);
        const prior = (await listKnowledgeForOwner(db, owner.organizationId, owner.actorId)).filter(
          (row) => row.fingerprint === fingerprint,
        );
        const blocked = prior.some((row) =>
          ['rejected', 'active', 'proposed', 'superseded'].includes(row.status),
        );
        if (!blocked) {
          const proposal = await createKnowledgeEntry(db, {
            organizationId: owner.organizationId,
            ownerId: owner.actorId,
            collection,
            userScope: 'professional',
            kind: 'proposal',
            status: 'proposed',
            authorization: 'unconfirmed',
            body: signal.body,
            keywords: keywordsFor(signal.body, collection),
            topic: topicFor(signal.body, collection),
            fingerprint,
            sourceRequestId: requestId,
            revision: 1,
          });
          notice =
            'I can save this as a standing preference if you reply yes to this message, or confirm proposal ' +
            (proposal.proposalId ?? proposal.id) +
            '.';
        }
      }
    } else if (signal.kind === 'confirm') {
      let proposal: CoreKnowledgeRecord | null = null;
      if (signal.proposalId) {
        proposal = await findKnowledgeByProposalId(
          db,
          owner.organizationId,
          owner.actorId,
          signal.proposalId,
        );
        if (!proposal || proposal.status !== 'proposed') {
          notice = 'That proposal is missing, stale, or already resolved.';
          proposal = null;
        }
      } else {
        const bound = await bindDirectReplyProposal(db, owner, parentRequestId);
        if (!bound.ok) notice = bound.notice;
        else proposal = bound.proposal;
      }
      if (proposal) notice = await confirmProposal(db, owner, proposal, message);
    } else if (signal.kind === 'reject') {
      let proposal: CoreKnowledgeRecord | null = null;
      if (signal.proposalId) {
        proposal = await findKnowledgeByProposalId(
          db,
          owner.organizationId,
          owner.actorId,
          signal.proposalId,
        );
        if (!proposal || proposal.status !== 'proposed') {
          notice = 'That proposal is missing, stale, or already resolved.';
          proposal = null;
        }
      } else {
        const bound = await bindDirectReplyProposal(db, owner, parentRequestId);
        if (!bound.ok) notice = bound.notice;
        else proposal = bound.proposal;
      }
      if (proposal) {
        await updateKnowledgeStatus(
          db,
          owner.organizationId,
          owner.actorId,
          proposal.id,
          'rejected',
        );
        notice =
          'Rejected proposal ' +
          (proposal.proposalId ?? proposal.id) +
          '. I will not suggest it again.';
      }
    } else if (signal.kind === 'retract') {
      const active = await listKnowledgeForOwner(db, owner.organizationId, owner.actorId, 'active');
      const targets = signal.proposalId
        ? active.filter(
            (row) => row.id === signal.proposalId || row.proposalId === signal.proposalId,
          )
        : active.filter((row) => keywordHits(row.keywords, message) > 0);
      if (targets.length === 0) {
        notice = 'There is no matching saved instruction to retract.';
      } else if (!signal.proposalId && targets.length > 1) {
        notice = 'More than one saved instruction matches. Say which one to retract.';
      } else {
        const target = targets[0]!;
        await updateKnowledgeStatus(
          db,
          owner.organizationId,
          owner.actorId,
          target.id,
          'retracted',
          { retractedAt: new Date() },
        );
        notice = 'Retracted saved instruction ' + target.id + '. It will no longer be applied.';
      }
    }
  }

  const active = await listKnowledgeForOwner(db, owner.organizationId, owner.actorId, 'active');
  const picked = selectRelevantKnowledge(message, active);
  return {
    notice,
    retrieved: picked.selected,
    refs: picked.selected.map((item) => ({ id: item.id, revision: item.revision })),
    block: knowledgeBlock(picked.selected),
    conflictDropped: picked.dropped,
  };
}

export function learningPromptSuffix(notice: string | null): string {
  if (!notice) return '';
  return '\n\nTell the owner briefly: ' + notice;
}
