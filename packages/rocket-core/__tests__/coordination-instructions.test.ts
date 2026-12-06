import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CORE_INSTRUCTION_CATALOG,
  CURRENT_INSTRUCTION_REVISION,
  STANDING_INSTRUCTION_IDS,
  type InstructionFailure,
  type InstructionRecord,
  instructionCanonicalBody,
  retrieveInstructions,
} from '../src/instructions.js';

/**
 * Expected-instruction fixtures for independent review.
 * The implementing agent does not certify that this list is the right set of instructions.
 * A reviewer other than the implementer checks each row before ready.
 */
export const EXPECTED_INSTRUCTION_FIXTURES: readonly {
  readonly id: string;
  readonly capabilityId: string;
  readonly expectedIds?: readonly string[];
  readonly expectedHome?: { readonly instructionId: string; readonly home: string };
  readonly expectedFailure?: InstructionFailure;
  readonly note: string;
}[] = [
  {
    id: 'F01',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'synthetic-page-read returns its own instruction plus PS-R, CA-0, and BX-15',
  },
  {
    id: 'F02',
    capabilityId: 'report',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'report'],
    note: 'report returns its own instruction plus the standing set',
  },
  {
    id: 'F03',
    capabilityId: 'cancel',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'cancel'],
    note: 'cancel returns its own instruction plus the standing set',
  },
  {
    id: 'F04',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: { instructionId: 'PS-R', home: 'docs/rocket-core/reference/OPEN_ITEMS.md' },
    note: 'PS-R points at Open Items and does not restate the allowlist decision',
  },
  {
    id: 'F05',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: { instructionId: 'CA-0', home: 'docs/rocket-core/reference/OPEN_ITEMS.md' },
    note: 'CA-0 points at Open Items and does not restate the consequential-action decision',
  },
  {
    id: 'F06',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: {
      instructionId: 'BX-15',
      home: 'docs/rocket-core/reference/BROWSER_CONTROLS.md',
    },
    note: 'BX-15 points at Browser Execution Controls and does not restate the injection control',
  },
  {
    id: 'F07',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: {
      instructionId: 'synthetic-page-read',
      home: 'packages/rocket-core/src/capability.ts',
    },
    note: 'the capability instruction points at the code-defined registry',
  },
  {
    id: 'F08',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'pointers name the home; they do not copy the standing-rule text',
  },
  {
    id: 'F09',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'four applicable instructions are a successful retrieval, not an error',
  },
  {
    id: 'F10',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'canonical serialization is byte-identical across two retrievals',
  },
  {
    id: 'F11',
    capabilityId: 'report',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'report'],
    note: 'returned instruction ids are sorted',
  },
  {
    id: 'F12',
    capabilityId: 'cancel',
    expectedIds: ['BX-15', 'CA-0', 'PS-R', 'cancel'],
    note: 'each production pin matches the digest of its canonical body',
  },
  {
    id: 'F13',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'missing',
    note: 'a known capability with no own instruction escalates missing',
  },
  {
    id: 'F14',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'conflicting',
    note: 'two PS-R records with different pointers escalate conflicting',
  },
  {
    id: 'F15',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'ambiguous',
    note: 'two identical PS-R records escalate ambiguous',
  },
  {
    id: 'F16',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'stale',
    note: 'a revision other than the current pin revision escalates stale',
  },
  {
    id: 'F17',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'tampered',
    note: 'a digest that does not match the pin escalates tampered',
  },
  {
    id: 'F18',
    capabilityId: 'synthetic-page-read',
    expectedFailure: 'unresolvable',
    note: 'a blank home escalates unresolvable',
  },
  {
    id: 'F19',
    capabilityId: 'not-registered',
    expectedFailure: 'unresolvable',
    note: 'an unknown capability id escalates unresolvable and does not default-allow',
  },
];

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const KNOWN = ['synthetic-page-read', 'report', 'cancel'] as const;

function retrieve(
  capabilityId: string,
  catalog: readonly InstructionRecord[] = CORE_INSTRUCTION_CATALOG,
  digest: (body: string) => string = sha256,
) {
  return retrieveInstructions({
    capabilityId,
    catalog,
    knownCapabilityIds: KNOWN,
    requiredIds: [capabilityId, ...STANDING_INSTRUCTION_IDS],
    digest,
    currentRevision: CURRENT_INSTRUCTION_REVISION,
  });
}

function replaceRecord(id: string, patch: Partial<InstructionRecord>): InstructionRecord[] {
  return CORE_INSTRUCTION_CATALOG.map((record) =>
    record.id === id ? { ...record, ...patch } : record,
  );
}

describe('coordination instructions', () => {
  it('covers at least 12 expected-instruction fixtures', () => {
    expect(EXPECTED_INSTRUCTION_FIXTURES.length).toBeGreaterThanOrEqual(12);
  });

  it.each(EXPECTED_INSTRUCTION_FIXTURES)('$id $note', (fixture) => {
    const standingText = [
      'circumvention',
      'consequential action catalog',
      'injection_suspected means',
    ];
    if (fixture.id === 'F13') {
      const result = retrieve(
        fixture.capabilityId,
        CORE_INSTRUCTION_CATALOG.filter((record) => record.id !== 'synthetic-page-read'),
      );
      expect(result).toEqual({
        outcome: 'escalated',
        failure: 'missing',
        instructionId: 'synthetic-page-read',
      });
      return;
    }
    if (fixture.id === 'F14') {
      const psr = CORE_INSTRUCTION_CATALOG.find((record) => record.id === 'PS-R');
      const result = retrieve(fixture.capabilityId, [
        ...CORE_INSTRUCTION_CATALOG,
        { ...psr!, pointer: 'A different PS-R pointer.', pin: 'not-consulted' },
      ]);
      expect(result).toMatchObject({
        outcome: 'escalated',
        failure: 'conflicting',
        instructionId: 'PS-R',
      });
      return;
    }
    if (fixture.id === 'F15') {
      const psr = CORE_INSTRUCTION_CATALOG.find((record) => record.id === 'PS-R');
      const result = retrieve(fixture.capabilityId, [...CORE_INSTRUCTION_CATALOG, { ...psr! }]);
      expect(result).toMatchObject({
        outcome: 'escalated',
        failure: 'ambiguous',
        instructionId: 'PS-R',
      });
      return;
    }
    if (fixture.id === 'F16') {
      const result = retrieve(fixture.capabilityId, replaceRecord('PS-R', { revision: 'old' }));
      expect(result).toEqual({ outcome: 'escalated', failure: 'stale', instructionId: 'PS-R' });
      return;
    }
    if (fixture.id === 'F17') {
      const result = retrieve(fixture.capabilityId, CORE_INSTRUCTION_CATALOG, () => 'not-the-pin');
      expect(result).toMatchObject({ outcome: 'escalated', failure: 'tampered' });
      return;
    }
    if (fixture.id === 'F18') {
      const result = retrieve(fixture.capabilityId, replaceRecord('BX-15', { home: '  ' }));
      expect(result).toEqual({
        outcome: 'escalated',
        failure: 'unresolvable',
        instructionId: 'BX-15',
      });
      return;
    }
    if (fixture.id === 'F19') {
      const result = retrieve(fixture.capabilityId);
      expect(result).toEqual({
        outcome: 'escalated',
        failure: 'unresolvable',
        instructionId: 'not-registered',
      });
      return;
    }

    const result = retrieve(fixture.capabilityId);
    expect(result.outcome).toBe('retrieved');
    if (result.outcome !== 'retrieved') return;
    expect(result.instructions.map((item) => item.id)).toEqual([...(fixture.expectedIds ?? [])]);
    expect(result.instructions.map((item) => item.id)).toEqual(
      [...result.instructions.map((item) => item.id)].sort((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    );
    if (fixture.expectedHome) {
      const match = result.instructions.find(
        (item) => item.id === fixture.expectedHome?.instructionId,
      );
      expect(match?.home).toBe(fixture.expectedHome.home);
    }
    if (fixture.id === 'F08') {
      const blob = result.instructions.map((item) => item.pointer).join('\n');
      for (const phrase of standingText) {
        expect(blob).not.toContain(phrase);
      }
    }
    if (fixture.id === 'F09') {
      expect(result.instructions.length).toBeGreaterThan(1);
    }
    if (fixture.id === 'F10') {
      const again = retrieve(fixture.capabilityId);
      expect(again).toEqual(result);
      if (again.outcome === 'retrieved') {
        expect(again.canonical).toBe(result.canonical);
        expect(result.canonical.endsWith('\n')).toBe(true);
        expect(result.canonical.includes('\r')).toBe(false);
      }
    }
    if (fixture.id === 'F12') {
      for (const record of CORE_INSTRUCTION_CATALOG) {
        expect(sha256(instructionCanonicalBody(record))).toBe(record.pin);
      }
    }
  });
});
