/** Owner standing instructions. Each entry points at its home; it does not restate the rule. */
export const STANDING_INSTRUCTION_IDS = ['PS-R', 'CA-0', 'BX-15'] as const;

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

export interface InstructionRecord {
  readonly id: string;
  /** `*` applies to every capability. Otherwise the record applies to that capability id only. */
  readonly capabilityId: string;
  readonly home: string;
  readonly pointer: string;
  readonly revision: string;
  /** Digest of the canonical body, which omits this field. */
  readonly pin: string;
}

export interface RetrievedInstruction {
  readonly id: string;
  readonly capabilityId: string;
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
      home: item.home,
      id: item.id,
      pointer: item.pointer,
      revision: item.revision,
    })),
  })}\n`;
}

export function instructionCanonicalBody(record: InstructionRecord): string {
  return `${canonicalize({
    capabilityId: record.capabilityId,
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
    home: 'docs/rocket-core/reference/OPEN_ITEMS.md',
    pointer: 'PS-R, Open Items §1.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: 'ff6f65338706b3d311b513546f35271522fdaf2a27473381dc0a2ef51669e31a',
  },
  {
    id: 'CA-0',
    capabilityId: '*',
    home: 'docs/rocket-core/reference/OPEN_ITEMS.md',
    pointer: 'CA-0, Open Items §1.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '4186d5412223d6416831e6cd412499bcb2b41d4b247d887796d2f65aa4611287',
  },
  {
    id: 'BX-15',
    capabilityId: '*',
    home: 'docs/rocket-core/reference/BROWSER_CONTROLS.md',
    pointer: 'BX-15, Browser Execution Controls §1.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '8588c966c79e68d000a28cca138c30ba3f53bda97ee05c97f7dddfde8404de04',
  },
  {
    id: 'synthetic-page-read',
    capabilityId: 'synthetic-page-read',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability synthetic-page-read instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '9aba8e4fc9401de42243c73c09bc446eeb52fe3efd73903a8f95e89378391f32',
  },
  {
    id: 'report',
    capabilityId: 'report',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability report instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: '203a726d0a64cd2e187f6e8249a080543ac34e8bb9d74f7e41ad7d08eb9b384b',
  },
  {
    id: 'cancel',
    capabilityId: 'cancel',
    home: 'packages/rocket-core/src/capability.ts',
    pointer: 'Capability cancel instructions field in the code-defined registry.',
    revision: CURRENT_INSTRUCTION_REVISION,
    pin: 'ee0b9c5fa3e64dd7a34b544425516995d6702ea828fccf7114124174742ff3ef',
  },
];

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function applies(record: InstructionRecord, capabilityId: string): boolean {
  return record.capabilityId === '*' || record.capabilityId === capabilityId;
}

function bodiesDiffer(left: InstructionRecord, right: InstructionRecord): boolean {
  return instructionCanonicalBody(left) !== instructionCanonicalBody(right);
}

/**
 * Retrieve every applicable instruction for a capability id.
 * Missing, conflicting, ambiguous, stale, tampered, or unresolvable input escalates.
 * Multiple applicable instructions are returned together; that is not an error (EDD-35).
 */
export function retrieveInstructions(input: {
  readonly capabilityId: string;
  readonly catalog: readonly InstructionRecord[];
  readonly knownCapabilityIds: readonly string[];
  readonly requiredIds: readonly string[];
  readonly digest: (canonicalBody: string) => string;
  readonly currentRevision: string;
}): InstructionRetrieval {
  if (input.capabilityId.trim() === '' || !input.knownCapabilityIds.includes(input.capabilityId)) {
    return { outcome: 'escalated', failure: 'unresolvable', instructionId: input.capabilityId };
  }

  const applicable = input.catalog.filter((record) => applies(record, input.capabilityId));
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
      instructions: instructions.map((item) => ({
        home: item.home,
        id: item.id,
        pointer: item.pointer,
        revision: item.revision,
      })),
    })}\n`,
  };
}
