/**
 * Owner standing instructions point at their homes. They do not restate the rules.
 * BX-15 is proposed and not in force (BROWSER_CONTROLS §1). It is not retrieved.
 * Injection handling stays in `injectionSuspected` and the browser adapter.
 * BX-15 applicability to synthetic pages is unresolved; the ACTIVE_DEVELOPMENT_PLAN §6 acceptance 5 citation covers only the injection stop, which stays in injectionSuspected and the browser adapter. BROWSER_CONTROLS BX-1 to BX-14 are enforced in code where they apply to synthetic pages and are not retrieved as instructions.
 */
export const UNIVERSAL_INSTRUCTION_IDS = ['CA-0'] as const;
export const BROWSER_INSTRUCTION_IDS = ['PS-R'] as const;

/** Universal standing instructions. Browser-only instructions are separate. */
export const STANDING_INSTRUCTION_IDS = UNIVERSAL_INSTRUCTION_IDS;

export const CURRENT_INSTRUCTION_REVISION = 'current';

export const INSTRUCTION_FAILURES = [
  'missing',
  'conflicting',
  'ambiguous',
  'stale',
  'tampered',
  'unresolvable',
] as const;

export type InstructionFailure = (typeof INSTRUCTION_FAILURES)[number];

export type InstructionAudience = 'all' | 'browser';

export interface InstructionRecord {
  readonly id: string;
  /** `*` applies to every capability. Otherwise the record applies to that capability id only. */
  readonly capabilityId: string;
  /** `*` applies to every version. Otherwise the record applies to that version only. */
  readonly capabilityVersion: string;
  /** `browser` is withheld from capabilities that do not use the browser tool. */
  readonly audience: InstructionAudience;
  readonly home: string;
  readonly pointer: string;
  readonly revision: string;
  /** Digest of the canonical body, which omits this field. */
  readonly pin: string;
}

export interface RetrievedInstruction {
  readonly id: string;
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly home: string;
  readonly pointer: string;
  readonly revision: string;
}

export type InstructionRetrieval =
  | {
      readonly outcome: 'retrieved';
      readonly instructions: readonly RetrievedInstruction[];
      readonly canonical: string;
    }
  | {
      readonly outcome: 'escalated';
      readonly failure: InstructionFailure;
      readonly instructionId: string;
    };

export function usesBrowser(tools: readonly string[]): boolean {
  return tools.includes('browser-deterministic') || tools.includes('browser-ai');
}

export function requiredInstructionIds(input: {
  readonly id: string;
  readonly tools: readonly string[];
}): readonly string[] {
  const ids: string[] = [input.id, ...UNIVERSAL_INSTRUCTION_IDS];
  if (usesBrowser(input.tools)) {
    ids.push(...BROWSER_INSTRUCTION_IDS);
  }
  return ids;
}

/**
 * Canonical serialization: object keys sorted, no insignificant whitespace, one trailing LF.
 * Arrays keep their existing order.
 */
export function canonicalize(value: unknown): string {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(',')}}`;
}

export function assembleContext(input: {
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly instructions: readonly RetrievedInstruction[];
}): string {
  const instructions = [...input.instructions].sort((left, right) => compareIds(left.id, right.id));
  return `${canonicalize({
    capabilityId: input.capabilityId,
    capabilityVersion: input.capabilityVersion,
    instructions: instructions.map((item) => ({
      capabilityVersion: item.capabilityVersion,
      home: item.home,
      id: item.id,
      pointer: item.pointer,
      revision: item.revision,
    })),
  })}\n`;
}

export function instructionCanonicalBody(record: InstructionRecord): string {
  return `${canonicalize({
    audience: record.audience,
    capabilityId: record.capabilityId,
    capabilityVersion: record.capabilityVersion,
    home: record.home,
    id: record.id,
    pointer: record.pointer,
    revision: record.revision,
  })}\n`;
}

export const CORE_INSTRUCTION_CATALOG: readonly InstructionRecord[] = [
  {
    id: 'PS-R',
    capabilityId: '*',
    capabilityVersion: '*',
    audience: 'browser',
    home: 'docs/rocket-core/DECISION_REGISTER.md',
    pointer: 'PS-R, Decision Register §2c (owner approval t168u). Open Items §1 tracks it.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '1b2e37b18e74b25a8a8e2a6d01b7e7fe8fd3cf886d9f154db9d3c530adbfa8ae',
  },
  {
    id: 'CA-0',
    capabilityId: '*',
    capabilityVersion: '*',
    audience: 'all',
    home: 'docs/rocket-core/DECISION_REGISTER.md',
    pointer: 'CA-0, Decision Register §2c (owner approval t168u). Open Items §1 tracks it.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '48e242b6f242ff5919fc4093d6e0c68ab27aef650cb66816a1f798c747354675',
  },
  {
    id: 'synthetic-page-read',
    capabilityId: 'synthetic-page-read',
    capabilityVersion: '1',
    audience: 'all',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability synthetic-page-read instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: 'efdb24b9fd570185ee0edc9dc49586dbfb9966f4be431697237692a3b016d239',
  },
  {
    id: 'report',
    capabilityId: 'report',
    capabilityVersion: '1',
    audience: 'all',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability report instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '38c04f3909bc22d4744d0204c866d4434af89f6c035653e082dc0b1cd924c686',
  },
  {
    id: 'cancel',
    capabilityId: 'cancel',
    capabilityVersion: '1',
    audience: 'all',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability cancel instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: 'f1ec063a1658a77b4925a7f1a8baae3ff183107d69268cb44e4236110b29b1e7',
  },
  {
    id: 'synthetic-ai-browse',
    capabilityId: 'synthetic-ai-browse',
    capabilityVersion: '1',
    audience: 'all',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability synthetic-ai-browse instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '44537da2425cb0f1710bbfc7c9d3fa12e3ad1b8f095f79d727a7264971c6f1cb',
  },
  {
    id: 'contact-intelligence-lookup',
    capabilityId: 'contact-intelligence-lookup',
    capabilityVersion: '1',
    audience: 'all',
    home: 'packages/rocket-core/src/capability.ts',
    pointer:
      'Capability contact-intelligence-lookup instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '7e25b5625801c9aa5838a4335b8beaa36f87a0ea469a186ed92c5261dfb05e1e',
  },
];

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function applies(
  record: InstructionRecord,
  input: {
    readonly capabilityId: string;
    readonly capabilityVersion: string;
    readonly browser: boolean;
  },
): boolean {
  if (record.capabilityId !== '*' && record.capabilityId !== input.capabilityId) {
    return false;
  }
  if (record.capabilityVersion !== '*' && record.capabilityVersion !== input.capabilityVersion) {
    return false;
  }
  if (record.audience === 'browser' && !input.browser) {
    return false;
  }
  return true;
}

function bodiesDiffer(left: InstructionRecord, right: InstructionRecord): boolean {
  return instructionCanonicalBody(left) !== instructionCanonicalBody(right);
}

/**
 * Retrieve every applicable instruction for a capability id and version.
 * A record pinned to another version does not apply. Missing, conflicting, ambiguous,
 * stale, tampered, or unresolvable input escalates. Multiple applicable instructions
 * are returned together; that is not an error (EDD-35).
 */
export function retrieveInstructions(input: {
  readonly capabilityId: string;
  readonly capabilityVersion: string;
  readonly browser: boolean;
  readonly catalog: readonly InstructionRecord[];
  readonly knownCapabilityIds: readonly string[];
  readonly requiredIds: readonly string[];
  readonly digest: (canonicalBody: string) => string;
  readonly currentRevision: string;
}): InstructionRetrieval {
  if (
    input.capabilityId.trim() === '' ||
    input.capabilityVersion.trim() === '' ||
    !input.knownCapabilityIds.includes(input.capabilityId)
  ) {
    return {
      outcome: 'escalated',
      failure: 'unresolvable',
      instructionId: input.capabilityId,
    };
  }

  const applicable = input.catalog.filter((record) => applies(record, input));
  for (const record of applicable) {
    if (record.home.trim() === '' || record.pointer.trim() === '') {
      return { outcome: 'escalated', failure: 'unresolvable', instructionId: record.id };
    }
  }

  for (const requiredId of input.requiredIds) {
    if (!applicable.some((record) => record.id === requiredId)) {
      return { outcome: 'escalated', failure: 'missing', instructionId: requiredId };
    }
  }

  const byId = new Map<string, InstructionRecord[]>();
  for (const record of applicable) {
    const group = byId.get(record.id) ?? [];
    group.push(record);
    byId.set(record.id, group);
  }

  const ids = [...byId.keys()].sort(compareIds);
  for (const id of ids) {
    const group = byId.get(id) ?? [];
    if (group.length < 2) continue;
    const first = group[0];
    if (first !== undefined && group.some((record) => bodiesDiffer(record, first))) {
      return { outcome: 'escalated', failure: 'conflicting', instructionId: id };
    }
    return { outcome: 'escalated', failure: 'ambiguous', instructionId: id };
  }

  for (const record of applicable) {
    if (record.revision !== input.currentRevision) {
      return { outcome: 'escalated', failure: 'stale', instructionId: record.id };
    }
  }

  for (const record of applicable) {
    const observed = input.digest(instructionCanonicalBody(record));
    if (observed !== record.pin) {
      return { outcome: 'escalated', failure: 'tampered', instructionId: record.id };
    }
  }

  const instructions: RetrievedInstruction[] = [];
  for (const id of ids) {
    const record = byId.get(id)?.[0];
    if (record === undefined) {
      return { outcome: 'escalated', failure: 'unresolvable', instructionId: id };
    }
    instructions.push({
      id: record.id,
      capabilityId: record.capabilityId,
      capabilityVersion: record.capabilityVersion,
      home: record.home,
      pointer: record.pointer,
      revision: record.revision,
    });
  }

  return {
    outcome: 'retrieved',
    instructions,
    canonical: `${canonicalize({
      capabilityId: input.capabilityId,
      capabilityVersion: input.capabilityVersion,
      instructions: instructions.map((item) => ({
        capabilityVersion: item.capabilityVersion,
        home: item.home,
        id: item.id,
        pointer: item.pointer,
        revision: item.revision,
      })),
    })}\n`,
  };
}
