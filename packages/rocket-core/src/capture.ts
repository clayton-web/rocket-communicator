import { addUtcMilliseconds, parseUtcInstant } from './instant.js';
import {
  CAPTURE_PROPERTY_LINKED_TASK,
  PROPERTY_LINKED_TASK_CAPTURE,
  clarificationRequired,
  policyRejection,
  type ClarificationGap,
  type IntegrityEvidence,
  type Outcome,
  type PolicyConfig,
  type PropertyCandidate,
  type TaskCaptureProposal,
} from './types.js';

export interface PrepareCaptureInput {
  readonly now: string;
  readonly policy: PolicyConfig;
  readonly interpretation: unknown;
  readonly authorizedProperties: readonly PropertyCandidate[];
  readonly proposalId: string;
  readonly actorId: string;
  readonly organizationId: string;
  readonly version: number;
  readonly integrityEvidence: IntegrityEvidence;
  readonly selectedPropertyId?: string;
}

export function preparePropertyLinkedTask(input: PrepareCaptureInput): Outcome {
  const interpretation = readInterpretation(input.interpretation);
  if (interpretation === null) return policyRejection(['invalid-input']);
  if (interpretation.capability !== PROPERTY_LINKED_TASK_CAPTURE) {
    return { kind: 'unsupported-capability', capability: interpretation.capability };
  }

  const now = parseUtcInstant(input.now);
  if (!now.ok) return policyRejection(['invalid-now']);

  const validity = readPolicy(input.policy);
  if (validity === null) return policyRejection(['invalid-input']);

  if (
    !isNonEmptyString(input.proposalId) ||
    !isNonEmptyString(input.actorId) ||
    !isNonEmptyString(input.organizationId)
  ) {
    return policyRejection(['invalid-input']);
  }
  if (!Number.isSafeInteger(input.version) || input.version < 1) {
    return policyRejection(['invalid-input']);
  }
  const evidence = readEvidence(input.integrityEvidence);
  if (evidence === null) return policyRejection(['invalid-input']);

  const properties = readPropertySet(input.authorizedProperties);
  if (properties === null) return policyRejection(['invalid-input']);

  let followUp = null as TaskCaptureProposal['payload']['followUpAt'];
  if (interpretation.followUpAt !== undefined) {
    const parsedFollowUp = parseUtcInstant(interpretation.followUpAt);
    if (!parsedFollowUp.ok) return policyRejection(['invalid-follow-up']);
    followUp = parsedFollowUp.instant;
  }

  if (input.selectedPropertyId !== undefined) {
    if (!isNonEmptyString(input.selectedPropertyId)) return policyRejection(['invalid-input']);
    if (!properties.ids.has(input.selectedPropertyId)) {
      return policyRejection(['property-not-authorized']);
    }
  }

  const gaps: ClarificationGap[] = [];
  if (!isPresentText(interpretation.taskDescription)) {
    gaps.push({ code: 'missing-task-description' });
  }

  const propertyId = resolveProperty(
    properties.ids,
    interpretation.propertyReference,
    input.selectedPropertyId,
  );
  if (propertyId.kind === 'gap') gaps.push(propertyId.gap);
  if (gaps.length > 0) return clarificationRequired(gaps);

  const expiry = addUtcMilliseconds(now.instant, validity);
  if (!expiry.ok || propertyId.kind !== 'chosen') return policyRejection(['invalid-expiry']);

  const proposal: TaskCaptureProposal = {
    proposalId: input.proposalId,
    version: input.version,
    organizationId: input.organizationId,
    actorId: input.actorId,
    capability: PROPERTY_LINKED_TASK_CAPTURE,
    actionType: CAPTURE_PROPERTY_LINKED_TASK,
    propertyId: propertyId.propertyId,
    payload: {
      taskDescription: interpretation.taskDescription ?? '',
      followUpAt: followUp,
    },
    expiresAt: expiry.instant,
    integrityEvidence: evidence,
  };
  return { kind: 'proposal-prepared', proposal };
}

interface ReadProperties {
  readonly ids: ReadonlySet<string>;
}

function readPropertySet(value: readonly PropertyCandidate[]): ReadProperties | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null;
    if (!isNonEmptyString(entry.propertyId) || typeof entry.label !== 'string') return null;
    if (ids.has(entry.propertyId)) return null;
    ids.add(entry.propertyId);
  }
  return { ids };
}

interface ReadInterpretation {
  readonly capability: string;
  readonly propertyReference?: string;
  readonly taskDescription?: string;
  readonly followUpAt?: string;
}

function readInterpretation(value: unknown): ReadInterpretation | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.capability !== 'string' || record.capability.length === 0) return null;
  const propertyReference = readOptionalString(record, 'propertyReference');
  const taskDescription = readOptionalString(record, 'taskDescription');
  const followUpAt = readOptionalString(record, 'followUpAt');
  if (propertyReference === false || taskDescription === false || followUpAt === false) return null;
  return {
    capability: record.capability,
    ...(propertyReference === undefined ? {} : { propertyReference }),
    ...(taskDescription === undefined ? {} : { taskDescription }),
    ...(followUpAt === undefined ? {} : { followUpAt }),
  };
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined | false {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  return typeof record[key] === 'string' ? record[key] : false;
}

function readPolicy(value: PolicyConfig): number | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!isPositiveDuration(value.proposalValidityMs)) return null;
  if (!isOptionalDuration(value.conversationIdleMs)) return null;
  if (!isOptionalDuration(value.absoluteLifeMs)) return null;
  if (!isOptionalDuration(value.safetyLimitMs)) return null;
  return value.proposalValidityMs;
}

function isOptionalDuration(value: number | undefined): boolean {
  return value === undefined || isPositiveDuration(value);
}

function isPositiveDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readEvidence(value: IntegrityEvidence): IntegrityEvidence | null {
  if (typeof value !== 'object' || value === null) return null;
  if (!isNonEmptyString(value.value)) return null;
  return { value: value.value };
}

function resolveProperty(
  ids: ReadonlySet<string>,
  propertyReference: string | undefined,
  selectedPropertyId: string | undefined,
):
  | { readonly kind: 'chosen'; readonly propertyId: string }
  | { readonly kind: 'gap'; readonly gap: ClarificationGap } {
  if (selectedPropertyId !== undefined) {
    return { kind: 'chosen', propertyId: selectedPropertyId };
  }
  if (propertyReference !== undefined && ids.has(propertyReference)) {
    return { kind: 'chosen', propertyId: propertyReference };
  }
  if (ids.size === 0) return { kind: 'gap', gap: { code: 'missing-property' } };
  return {
    kind: 'gap',
    gap: {
      code: 'ambiguous-property',
      candidatePropertyIds: [...ids].sort((left, right) => left.localeCompare(right)),
    },
  };
}

function isPresentText(value: string | undefined): boolean {
  return value !== undefined && value.trim().length > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
