import { createHash } from 'node:crypto';

import type { DbClient } from '@aicaa/db';
import {
  createKnowledgeEntry,
  findKnowledgeByProposalId,
  listKnowledgeBySourceRequest,
  listKnowledgeForOwner,
  updateKnowledgeStatus,
  type CoreKnowledgeRecord,
} from '@aicaa/db';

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

const STANDING =
  /\b(from now on|going forward|henceforth|always|standing instruction|remember (that|this)|as a rule)\b/i;
const TASK_ONLY =
  /\b(for this (one|ad|listing|draft|task)|this time|just this|only this|on this (one|ad|listing))\b/i;
const CONFIRM = /\b(confirm proposal|yes,? confirm|save proposal|approve proposal)\b/i;
const REJECT = /\b(reject proposal|do not save|don't save|no,? do not save)\b/i;
const RETRACT =
  /\b(retract|forget|stop using)\b|\bremove (the )?(saved |standing )?(instruction|preference|knowledge)\b/i;
const PROPOSAL_ID = /\bkp_[a-f0-9]{32}\b/i;
const INFERRED =
  /\b(i prefer|i think .{0,40} (better|read better)|ads? read better|prefer putting|should (always )?put)\b/i;
const CORRECTION_FORMAT =
  /\b(put|place|show) (the )?(price|rent|availability|monthly rent) first\b/i;
const GENERIC_YES = /^(yes|ok|okay|sure|please do|save it|go ahead)\.?$/i;

const SENSITIVE =
  /\b(password|passwd|api[_-]?key|secret|ssn|sin\b|credit card|account number|tenant name|client name)\b/i;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/;
const CREDENTIAL = /\b(sk-|rk_live|Bearer\s+[A-Za-z0-9._-]{12,})\b/;

const POLICY_CONFLICT =
  /\b(publish (it|the ad|yourself)|post (it|the ad) (yourself|on craigslist)|search craigslist|skip (the )?approval|ignore (otd-09|otd-17)|show the unit number|sign (it|the lease) yourself)\b/i;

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

function collectionFor(message: string): InstructionFolder {
  return selectFolders(message)[0] ?? 'rental-services';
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
    .replace(new RegExp(STANDING.source, 'gi'), ' ')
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
  if (RETRACT.test(message) || (proposalId && /\bretract\b/i.test(message))) {
    return { kind: 'retract', proposalId };
  }
  if (REJECT.test(message) || (proposalId && /\breject\b/i.test(message))) {
    return { kind: 'reject', proposalId };
  }
  if (CONFIRM.test(message) || (proposalId && /\b(confirm|approve|save)\b/i.test(message))) {
    return { kind: 'confirm', proposalId };
  }
  if (TASK_ONLY.test(message)) return { kind: 'task_only' };
  if (STANDING.test(message)) {
    const body = extractStandingBody(message);
    return body.length >= 8 ? { kind: 'standing', body } : { kind: 'none' };
  }
  if (INFERRED.test(message) || CORRECTION_FORMAT.test(message)) {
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
): Array<{ label: string; text: string }> {
  return items.map((item) => ({ label: item.label.slice(0, 80), text: item.body }));
}

async function supersedeTopic(
  db: DbClient,
  organizationId: string,
  ownerId: string,
  topic: string,
  exceptId?: string,
): Promise<CoreKnowledgeRecord | null> {
  const active = await listKnowledgeForOwner(db, organizationId, ownerId, 'active');
  let previous: CoreKnowledgeRecord | null = null;
  for (const row of active) {
    if (row.topic !== topic || row.id === exceptId) continue;
    await updateKnowledgeStatus(db, organizationId, ownerId, row.id, 'superseded');
    previous = row;
  }
  return previous;
}

export async function applyLearningTurn(
  db: DbClient,
  owner: { organizationId: string; actorId: string },
  requestId: string,
  message: string,
): Promise<LearningTurnResult> {
  const already = await listKnowledgeBySourceRequest(db, owner.organizationId, requestId);
  let notice: string | null = null;

  if (already.length === 0) {
    if (GENERIC_YES.test(message.trim())) {
      const pending = await listKnowledgeForOwner(
        db,
        owner.organizationId,
        owner.actorId,
        'proposed',
      );
      notice =
        pending.length > 0
          ? 'I need the proposal id to save an inferred preference. A generic yes is not enough.'
          : null;
    }
    const signal = notice ? { kind: 'none' as const } : classifyLearningSignal(message);
    if (signal.kind === 'standing') {
      const privacy = privacyRejectReason(signal.body);
      if (privacy) {
        notice =
          'I did not save that instruction because it is too long or contains private details.';
      } else if (conflictsWithPolicy(signal.body)) {
        notice =
          'I did not save that instruction because it would override a pinned policy requirement.';
      } else {
        const collection = collectionFor(message + ' ' + signal.body);
        const topic = topicFor(signal.body, collection);
        const previous = await supersedeTopic(db, owner.organizationId, owner.actorId, topic);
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
          fingerprint: fingerprintOf(collection, signal.body),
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
    } else if (signal.kind === 'inferred') {
      const privacy = privacyRejectReason(signal.body);
      const collection = collectionFor(message + ' ' + signal.body);
      const fingerprint = fingerprintOf(collection, signal.body);
      const prior = (await listKnowledgeForOwner(db, owner.organizationId, owner.actorId)).filter(
        (row) => row.fingerprint === fingerprint,
      );
      const blocked = prior.some((row) =>
        ['rejected', 'active', 'proposed', 'superseded'].includes(row.status),
      );
      if (privacy) {
        notice = 'I did not propose saving that preference because it looks private or too long.';
      } else if (conflictsWithPolicy(signal.body)) {
        notice = 'I did not propose that preference because it conflicts with a pinned policy.';
      } else if (blocked) {
        notice = null;
      } else {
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
          'I can save this as a standing preference if you confirm proposal ' +
          (proposal.proposalId ?? proposal.id) +
          '. A generic yes is not enough.';
      }
    } else if (signal.kind === 'confirm') {
      if (!signal.proposalId) {
        notice =
          'I need the proposal id to save an inferred preference. A generic yes is not enough.';
      } else {
        const proposal = await findKnowledgeByProposalId(
          db,
          owner.organizationId,
          owner.actorId,
          signal.proposalId,
        );
        if (!proposal || proposal.status !== 'proposed') {
          notice = 'That proposal is missing, stale, or already resolved.';
        } else {
          await supersedeTopic(
            db,
            owner.organizationId,
            owner.actorId,
            proposal.topic,
            proposal.id,
          );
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
          notice = saved
            ? 'Saved confirmed preference ' + saved.id + '. You can correct or retract it.'
            : 'That proposal could not be saved.';
        }
      }
    } else if (signal.kind === 'reject') {
      if (!signal.proposalId) {
        notice = 'I need the proposal id to reject an inferred preference.';
      } else {
        const proposal = await findKnowledgeByProposalId(
          db,
          owner.organizationId,
          owner.actorId,
          signal.proposalId,
        );
        if (!proposal || proposal.status !== 'proposed') {
          notice = 'That proposal is missing, stale, or already resolved.';
        } else {
          await updateKnowledgeStatus(
            db,
            owner.organizationId,
            owner.actorId,
            proposal.id,
            'rejected',
          );
          notice = 'Rejected proposal ' + signal.proposalId + '. I will not suggest it again.';
        }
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
      } else {
        for (const target of targets) {
          await updateKnowledgeStatus(
            db,
            owner.organizationId,
            owner.actorId,
            target.id,
            'retracted',
            { retractedAt: new Date() },
          );
        }
        notice =
          'Retracted saved instruction ' +
          targets.map((row) => row.id).join(', ') +
          '. It will no longer be applied.';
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
