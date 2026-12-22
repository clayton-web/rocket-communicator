import { randomBytes } from 'node:crypto';

import type { CoreDb } from './core-repository.js';

export const KNOWLEDGE_COLLECTIONS = ['rental-services', 'documents', 'administration'] as const;
export type KnowledgeCollection = (typeof KNOWLEDGE_COLLECTIONS)[number];

export const KNOWLEDGE_STATUSES = [
  'active',
  'proposed',
  'rejected',
  'superseded',
  'retracted',
] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export const KNOWLEDGE_KINDS = ['standing_instruction', 'confirmed_inference', 'proposal'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export const KNOWLEDGE_AUTHORIZATIONS = [
  'explicit_standing',
  'owner_confirmed',
  'unconfirmed',
] as const;
export type KnowledgeAuthorization = (typeof KNOWLEDGE_AUTHORIZATIONS)[number];

export interface CoreKnowledgeRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly ownerId: string;
  readonly collection: string;
  readonly userScope: string;
  readonly kind: string;
  readonly status: string;
  readonly authorization: string;
  readonly body: string;
  readonly keywords: string;
  readonly topic: string;
  readonly fingerprint: string;
  readonly sourceRequestId: string;
  readonly proposalId: string | null;
  readonly supersedesId: string | null;
  readonly revision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly retractedAt: Date | null;
}

export interface CreateKnowledgeInput {
  organizationId: string;
  ownerId: string;
  collection: KnowledgeCollection;
  userScope: 'professional' | 'user';
  kind: KnowledgeKind;
  status: KnowledgeStatus;
  authorization: KnowledgeAuthorization;
  body: string;
  keywords: string;
  topic: string;
  fingerprint: string;
  sourceRequestId: string;
  proposalId?: string | null;
  supersedesId?: string | null;
  revision: number;
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`;
}

export async function createKnowledgeEntry(
  db: CoreDb,
  input: CreateKnowledgeInput,
): Promise<CoreKnowledgeRecord> {
  const id = newId(input.kind === 'proposal' ? 'kp' : 'ke');
  return db.coreKnowledgeEntry.create({
    data: {
      id,
      organizationId: input.organizationId,
      ownerId: input.ownerId,
      collection: input.collection,
      userScope: input.userScope,
      kind: input.kind,
      status: input.status,
      authorization: input.authorization,
      body: input.body,
      keywords: input.keywords,
      topic: input.topic,
      fingerprint: input.fingerprint,
      sourceRequestId: input.sourceRequestId,
      proposalId: input.proposalId ?? (input.kind === 'proposal' ? id : null),
      supersedesId: input.supersedesId ?? null,
      revision: input.revision,
    },
  });
}

export async function listKnowledgeForOwner(
  db: CoreDb,
  organizationId: string,
  ownerId: string,
  status?: KnowledgeStatus,
): Promise<CoreKnowledgeRecord[]> {
  return db.coreKnowledgeEntry.findMany({
    where: {
      organizationId,
      ownerId,
      ...(status ? { status } : {}),
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });
}

export async function listKnowledgeBySourceRequest(
  db: CoreDb,
  organizationId: string,
  ownerId: string,
  sourceRequestId: string,
): Promise<CoreKnowledgeRecord[]> {
  return db.coreKnowledgeEntry.findMany({
    where: { organizationId, ownerId, sourceRequestId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export async function findKnowledgeByProposalId(
  db: CoreDb,
  organizationId: string,
  ownerId: string,
  proposalId: string,
): Promise<CoreKnowledgeRecord | null> {
  return db.coreKnowledgeEntry.findFirst({
    where: { organizationId, ownerId, proposalId },
  });
}

export async function updateKnowledgeStatus(
  db: CoreDb,
  organizationId: string,
  ownerId: string,
  id: string,
  status: KnowledgeStatus,
  extra: {
    authorization?: KnowledgeAuthorization;
    kind?: KnowledgeKind;
    retractedAt?: Date | null;
    revision?: number;
  } = {},
): Promise<CoreKnowledgeRecord | null> {
  const existing = await db.coreKnowledgeEntry.findFirst({
    where: { id, organizationId, ownerId },
  });
  if (!existing) return null;
  return db.coreKnowledgeEntry.update({
    where: { id },
    data: {
      status,
      ...(extra.authorization ? { authorization: extra.authorization } : {}),
      ...(extra.kind ? { kind: extra.kind } : {}),
      ...(extra.retractedAt !== undefined ? { retractedAt: extra.retractedAt } : {}),
      ...(extra.revision !== undefined ? { revision: extra.revision } : {}),
    },
  });
}
