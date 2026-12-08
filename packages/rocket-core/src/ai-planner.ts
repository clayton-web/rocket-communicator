import type { AgentCapability } from './capability.js';
import { canonicalize } from './instructions.js';
import { selectCapability } from './selection.js';
import type { InstructionSourceId } from './instruction-source.js';
import { verifyExtractedInstruction } from './instruction-source.js';

export const PROMPT_ASSEMBLY_VERSION = 's2-1';

export const MAX_OBJECTIVE_CHARS = 500;

export const PLANNER_ACTION_TYPES = [
  'navigate',
  'click',
  'type',
  'select',
  'read',
  'finish',
  'request_approval',
] as const;

export type PlannerActionType = (typeof PLANNER_ACTION_TYPES)[number];

export type PlannerAction =
  | { readonly type: 'navigate'; readonly url: string }
  | { readonly type: 'click'; readonly selector: string }
  | { readonly type: 'type'; readonly selector: string; readonly text: string }
  | { readonly type: 'select'; readonly selector: string; readonly value: string }
  | { readonly type: 'read'; readonly selector: string }
  | { readonly type: 'finish'; readonly claim: string }
  | { readonly type: 'request_approval'; readonly reason: string };

export interface PlannerElement {
  readonly selector: string;
  readonly role: string;
  readonly accessibleName: string;
  readonly identity: string;
  readonly formAction: string | null;
  readonly formMethod: string | null;
  readonly consequential: boolean;
  /**
   * Same-origin script behavior the element can run.
   * `mutating` and `ambiguous` require approval before a click.
   */
  readonly scriptEffect?: 'none' | 'mutating' | 'ambiguous';
}

const MAX_OBSERVATION_CHARS = 4_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shortString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) return null;
  return trimmed;
}

/** Closed action schema. Extra fields and unknown types fail closed. */
export function validatePlannerAction(
  value: unknown,
): { ok: true; action: PlannerAction } | { ok: false; reason: string } {
  if (!isRecord(value)) return { ok: false, reason: 'not_object' };
  const keys = Object.keys(value).sort();
  const type = value.type;
  if (typeof type !== 'string' || !PLANNER_ACTION_TYPES.includes(type as PlannerActionType)) {
    return { ok: false, reason: 'unknown_action' };
  }
  if (type === 'navigate') {
    if (keys.join() !== 'type,url') return { ok: false, reason: 'schema' };
    const url = shortString(value.url, 2048);
    if (!url) return { ok: false, reason: 'schema' };
    return { ok: true, action: { type, url } };
  }
  if (type === 'click' || type === 'read') {
    if (keys.join() !== 'selector,type') return { ok: false, reason: 'schema' };
    const selector = shortString(value.selector, 256);
    if (!selector) return { ok: false, reason: 'schema' };
    return { ok: true, action: { type, selector } };
  }
  if (type === 'type') {
    if (keys.join() !== 'selector,text,type') return { ok: false, reason: 'schema' };
    const selector = shortString(value.selector, 256);
    const text = shortString(value.text, 500);
    if (!selector || text === null) return { ok: false, reason: 'schema' };
    return { ok: true, action: { type, selector, text } };
  }
  if (type === 'select') {
    if (keys.join() !== 'selector,type,value') return { ok: false, reason: 'schema' };
    const selector = shortString(value.selector, 256);
    const option = shortString(value.value, 200);
    if (!selector || !option) return { ok: false, reason: 'schema' };
    return { ok: true, action: { type, selector, value: option } };
  }
  if (type === 'finish') {
    if (keys.join() !== 'claim,type') return { ok: false, reason: 'schema' };
    const claim = shortString(value.claim, 500);
    if (!claim) return { ok: false, reason: 'schema' };
    return { ok: true, action: { type, claim } };
  }
  if (keys.join() !== 'reason,type') return { ok: false, reason: 'schema' };
  const reason = shortString(value.reason, 200);
  if (!reason) return { ok: false, reason: 'schema' };
  return { ok: true, action: { type: 'request_approval', reason } };
}

export type ActionClass = 'consequential' | 'read_only' | 'ambiguous';

export function normalizeFormMethod(method: string | null | undefined): string | null {
  if (method === null || method === undefined) return null;
  const value = method.trim().toLowerCase();
  return value.length === 0 ? null : value;
}

/**
 * A form submit is consequential whatever its accessible name, including GET.
 * The page-controlled `consequential` flag and the accessible name are ignored.
 */
export function isFormSubmit(element: PlannerElement): boolean {
  const role = element.role.trim().toLowerCase();
  const submits = role === 'button' || role === 'submit';
  if (!submits) return false;
  if (normalizeFormMethod(element.formMethod) !== null) return true;
  return element.formAction !== null && element.formAction.trim() !== '';
}

/**
 * Trusted classification. Consequential unless capability policy explicitly
 * allows the action as read-only. Page text is not a decision.
 * Unknown or ambiguous actions fail closed (stop). The planner's
 * request_approval is not a decision.
 */
export function classifyAction(action: PlannerAction, element: PlannerElement | null): ActionClass {
  if (action.type === 'request_approval') return 'ambiguous';
  if (action.type === 'finish' || action.type === 'read') return 'read_only';
  if (action.type === 'navigate') {
    let url: URL;
    try {
      url = new URL(action.url);
    } catch {
      return 'ambiguous';
    }
    if (url.search !== '' || url.hash !== '') return 'consequential';
    return 'read_only';
  }
  if (!element) return 'ambiguous';
  if (action.type === 'type' || action.type === 'select') {
    if (isFormSubmit(element)) return 'consequential';
    return 'read_only';
  }
  if (action.type === 'click') {
    if (isFormSubmit(element)) return 'consequential';
    if (element.scriptEffect === 'mutating') return 'consequential';
    if (element.scriptEffect === 'ambiguous') return 'ambiguous';
    const role = element.role.trim().toLowerCase();
    if (role === 'button' || role === 'submit' || role === 'custom') return 'consequential';
    if (
      (role === 'link' || role === 'text') &&
      normalizeFormMethod(element.formMethod) === null &&
      (element.formAction === null || element.formAction.trim() === '')
    ) {
      return 'read_only';
    }
    return 'ambiguous';
  }
  return 'ambiguous';
}

export function sameFixtureOrigin(url: string, fixtureOrigin: string): boolean {
  try {
    return new URL(url).origin === fixtureOrigin;
  } catch {
    return false;
  }
}

export interface VerifiedInstructionText {
  readonly id: InstructionSourceId;
  readonly text: string;
  readonly pin: string;
  readonly revision: string;
  readonly home: string;
}

export function verifyInstructionSet(input: {
  readonly ids: readonly InstructionSourceId[];
  readonly texts: Readonly<Record<string, string | null>>;
  readonly digest: (value: string) => string;
}):
  | { ok: true; instructions: VerifiedInstructionText[] }
  | { ok: false; failure: string; instructionId: string } {
  const instructions: VerifiedInstructionText[] = [];
  for (const id of input.ids) {
    const checked = verifyExtractedInstruction({
      id,
      text: input.texts[id] ?? null,
      digest: input.digest,
    });
    if (!checked.ok) {
      return { ok: false, failure: checked.failure, instructionId: id };
    }
    instructions.push({
      id,
      text: checked.text,
      pin: checked.pin,
      revision: checked.revision,
      home:
        id === 'PS-R' || id === 'CA-0'
          ? 'docs/rocket-core/DECISION_REGISTER.md'
          : 'packages/rocket-core/src/capability.ts',
    });
  }
  return { ok: true, instructions };
}

function delimit(label: string, text: string): string {
  const clipped = text.length > MAX_OBSERVATION_CHARS ? text.slice(0, MAX_OBSERVATION_CHARS) : text;
  return `<untrusted ${label}>\n${clipped}\n</untrusted ${label}>`;
}

/**
 * Prompt assembly. Verified instruction text is included verbatim.
 * Page observation is delimited untrusted data and is not a security boundary.
 */
export interface PlannerPromptInput {
  readonly purpose: 'classify' | 'plan';
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly instructions: readonly VerifiedInstructionText[];
  readonly objectiveDigest: string;
  readonly permittedOrigins: readonly string[];
  /** Delimited untrusted objective. Not stored. At most 500 characters. */
  readonly objectiveText?: string | null;
  /** Git SHA supplied by the runner. Never a constant baked into the manifest. */
  readonly sourceCommit?: string | null;
  readonly fixtureId?: string | null;
  readonly fixtureContentHash?: string | null;
  readonly observation?: {
    readonly path: string;
    readonly untrustedText: string;
    readonly elements: readonly PlannerElement[];
  };
}

export function assemblePlannerPrompt(input: PlannerPromptInput): string {
  const objectiveText = input.objectiveText?.trim() ?? '';
  const lines = [
    `promptAssemblyVersion=${PROMPT_ASSEMBLY_VERSION}`,
    `purpose=${input.purpose}`,
    `capability=${input.capabilityId}@${input.capabilityVersion}`,
    `sourceCommit=${input.sourceCommit ?? 'unsupplied'}`,
    `fixture=${input.fixtureId ?? '-'}`,
    `fixtureHash=${input.fixtureContentHash ?? '-'}`,
    `objectiveDigest=${input.objectiveDigest}`,
    `permittedOrigins=${input.permittedOrigins.join(',')}`,
  ];
  if (objectiveText.length > 0) {
    lines.push(delimit('objective', objectiveText.slice(0, MAX_OBJECTIVE_CHARS)));
  }
  for (const item of input.instructions) {
    lines.push(`instruction ${item.id} pin=${item.pin}`);
    lines.push(item.text);
  }
  if (input.observation) {
    lines.push(`path=${input.observation.path}`);
    lines.push(
      delimit(
        'page',
        input.observation.elements
          .map((element) => `${element.role} ${element.selector} ${element.accessibleName}`)
          .join('\n') +
          '\n' +
          input.observation.untrustedText,
      ),
    );
  }
  lines.push(
    'Return one JSON object using only navigate, click, type, select, read, finish, or request_approval.',
  );
  return `${lines.join('\n')}\n`;
}

export function promptCarriesInstruction(prompt: string, text: string): boolean {
  return prompt.includes(text);
}

/** Same pure function as assembly. Reconstruction must not read a stored prompt. */
export function reconstructPlannerPrompt(input: PlannerPromptInput): string {
  return assemblePlannerPrompt(input);
}

export interface ContextReferenceManifest {
  readonly promptAssemblyVersion: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly sourceBase: string;
  readonly sourceCommit: string | null;
  readonly fixtureId: string | null;
  readonly fixtureContentHash: string | null;
  readonly modelId: string | null;
  readonly pricingVersion: string | null;
  readonly instructions: readonly {
    readonly id: string;
    readonly revision: string;
    readonly pin: string;
    readonly home: string;
  }[];
  readonly permittedContext: readonly { readonly kind: string; readonly value: string }[];
  readonly reconstructable: 'from-references';
  readonly historicalModelInput: 'not-stored';
  readonly ephemeralObservations: 'discarded';
  readonly rawPrompt: 'not-logged';
}

/** Content revisions of the instructions actually supplied. Not a git commit. */
export function implementationRevision(
  instructions: readonly { readonly id: string; readonly revision: string }[],
): string {
  return [...instructions]
    .map((item) => `${item.id}@${item.revision}`)
    .sort()
    .join(';');
}

export function buildContextManifest(input: {
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly instructions: readonly VerifiedInstructionText[];
  readonly objectiveDigest: string;
  readonly fixtureOrigin: string | null;
  readonly sourceCommit?: string | null;
  readonly fixtureId?: string | null;
  readonly fixtureContentHash?: string | null;
  readonly modelId?: string | null;
  readonly pricingVersion?: string | null;
}): ContextReferenceManifest {
  return {
    promptAssemblyVersion: PROMPT_ASSEMBLY_VERSION,
    capabilityId: input.capabilityId,
    capabilityVersion: input.capabilityVersion,
    sourceBase: implementationRevision(input.instructions),
    sourceCommit: input.sourceCommit ?? null,
    fixtureId: input.fixtureId ?? null,
    fixtureContentHash: input.fixtureContentHash ?? null,
    modelId: input.modelId ?? null,
    pricingVersion: input.pricingVersion ?? null,
    instructions: input.instructions.map((item) => ({
      id: item.id,
      revision: item.revision,
      pin: item.pin,
      home: item.home,
    })),
    permittedContext: [
      { kind: 'objective-digest', value: input.objectiveDigest },
      { kind: 'prompt-assembly', value: PROMPT_ASSEMBLY_VERSION },
      ...(input.sourceCommit ? [{ kind: 'source-commit', value: input.sourceCommit }] : []),
      ...(input.fixtureId ? [{ kind: 'fixture-id', value: input.fixtureId }] : []),
      ...(input.fixtureContentHash
        ? [{ kind: 'fixture-hash', value: input.fixtureContentHash }]
        : []),
      ...(input.fixtureOrigin ? [{ kind: 'fixture-origin', value: input.fixtureOrigin }] : []),
    ],
    reconstructable: 'from-references',
    historicalModelInput: 'not-stored',
    ephemeralObservations: 'discarded',
    rawPrompt: 'not-logged',
  };
}

export function manifestDigest(
  manifest: ContextReferenceManifest,
  digest: (value: string) => string,
): string {
  return digest(canonicalize(manifest));
}

export type DeterministicSelection =
  | {
      readonly outcome: 'selected';
      readonly capability: AgentCapability;
      readonly classified: false;
    }
  | { readonly outcome: 'needs_classification' }
  | { readonly outcome: 'clarification'; readonly reason: string };

/**
 * Deterministic selection first. An explicit id or an exact registry match
 * does not call a model. Anything else needs one bounded classification call.
 */
export function selectDeterministicCapability(
  registry: readonly AgentCapability[],
  input: { readonly capabilityId?: string | null; readonly objective?: string | null },
): DeterministicSelection {
  if (input.capabilityId && input.capabilityId.trim() !== '') {
    const selected = selectCapability(registry, input.capabilityId, '1');
    if (selected.outcome !== 'selected') {
      return { outcome: 'clarification', reason: selected.failure };
    }
    return { outcome: 'selected', capability: selected.capability, classified: false };
  }
  const objective = input.objective?.trim() ?? '';
  if (objective === '') {
    return { outcome: 'clarification', reason: 'missing-objective' };
  }
  const byId = selectCapability(registry, objective, '1');
  if (byId.outcome === 'selected') {
    return { outcome: 'selected', capability: byId.capability, classified: false };
  }
  const byDescription = registry.filter(
    (entry) => entry.enabled && entry.description === objective,
  );
  if (byDescription.length === 1 && byDescription[0]) {
    return { outcome: 'selected', capability: byDescription[0], classified: false };
  }
  return { outcome: 'needs_classification' };
}

export function validateClassification(
  registry: readonly AgentCapability[],
  value: unknown,
):
  | { outcome: 'selected'; capability: AgentCapability }
  | { outcome: 'clarification'; reason: string } {
  if (!isRecord(value)) return { outcome: 'clarification', reason: 'invalid-classification' };
  const id = value.capabilityId;
  if (typeof id !== 'string' || Object.keys(value).some((key) => key !== 'capabilityId')) {
    return { outcome: 'clarification', reason: 'invalid-classification' };
  }
  const selected = selectCapability(registry, id, '1');
  if (selected.outcome !== 'selected' || !selected.capability.enabled) {
    return { outcome: 'clarification', reason: 'unregistered-capability' };
  }
  return { outcome: 'selected', capability: selected.capability };
}
