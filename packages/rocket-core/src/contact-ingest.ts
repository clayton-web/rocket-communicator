import {
  normalizeEmail,
  normalizePersonName,
  normalizePhone,
  normalizePropertyAddress,
  normalizeUnitKey,
} from './contact-normalize.js';

export interface ContactIngestPartyInput {
  readonly displayName: string;
  readonly partyKind: 'person' | 'organization';
  readonly emails?: readonly string[];
  readonly phones?: readonly string[];
}

export interface ContactIngestPropertyInput {
  readonly address: string;
  readonly unitLabel?: string | null;
  readonly operationalStatus?: string | null;
}

export interface ContactIngestDocumentInput {
  readonly sha256: string;
  readonly driveFileId?: string | null;
  readonly isDuplicateIgnored?: boolean;
  readonly documentType: string;
}

export interface ContactIngestValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

const SHA256 = /^[0-9a-f]{64}$/;

export function validateContactIngestParty(
  input: ContactIngestPartyInput,
): ContactIngestValidation {
  const errors: string[] = [];
  if (normalizePersonName(input.displayName).length === 0) {
    errors.push('displayName is required');
  }
  if (input.partyKind !== 'person' && input.partyKind !== 'organization') {
    errors.push('partyKind must be person or organization');
  }
  for (const email of input.emails ?? []) {
    if (!normalizeEmail(email)) errors.push('email is invalid');
  }
  for (const phone of input.phones ?? []) {
    if (!normalizePhone(phone)) errors.push('phone is invalid');
  }
  return { ok: errors.length === 0, errors };
}

export function validateContactIngestProperty(
  input: ContactIngestPropertyInput,
): ContactIngestValidation {
  const errors: string[] = [];
  const normalized = normalizePropertyAddress(input.address, input.unitLabel ?? null);
  if (!normalized) errors.push('address could not be normalized');
  if (input.unitLabel && !normalizeUnitKey(input.unitLabel) && !normalized?.unitKey) {
    errors.push('unit label could not be normalized');
  }
  if (
    input.operationalStatus &&
    !['unknown', 'under_management', 'not_under_management', 'awaiting_buildium'].includes(
      input.operationalStatus,
    )
  ) {
    errors.push('operationalStatus is not a recognized value');
  }
  return { ok: errors.length === 0, errors };
}

export function validateContactIngestDocument(
  input: ContactIngestDocumentInput,
): ContactIngestValidation {
  const errors: string[] = [];
  if (!SHA256.test(input.sha256)) errors.push('sha256 must be 64 lowercase hex characters');
  if (input.documentType.trim().length === 0) errors.push('documentType is required');
  return { ok: errors.length === 0, errors };
}

export function canonicalPropertyKey(address: string, unitLabel?: string | null): string | null {
  return normalizePropertyAddress(address, unitLabel ?? null)?.canonicalKey ?? null;
}
