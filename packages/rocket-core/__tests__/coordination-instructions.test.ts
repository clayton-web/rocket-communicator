import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CORE_INSTRUCTION_CATALOG,
  CURRENT_INSTRUCTION_REVISION,
  type InstructionFailure,
  type InstructionRecord,
  assembleContext,
  instructionCanonicalBody,
  requiredInstructionIds,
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
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'synthetic-page-read returns its own instruction plus PS-R and CA-0',
  },
  {
    id: 'F02',
    capabilityId: 'report',
    expectedIds: ['CA-0', 'report'],
    note: 'report returns its own instruction plus the standing set',
  },
  {
    id: 'F03',
    capabilityId: 'cancel',
    expectedIds: ['CA-0', 'cancel'],
    note: 'cancel returns its own instruction plus the standing set',
  },
  {
    id: 'F04',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: { instructionId: 'PS-R', home: 'docs/rocket-core/DECISION_REGISTER.md' },
    note: 'PS-R points at Open Items and does not restate the allowlist decision',
  },
  {
    id: 'F05',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: { instructionId: 'CA-0', home: 'docs/rocket-core/DECISION_REGISTER.md' },
    note: 'CA-0 points at Open Items and does not restate the consequential-action decision',
  },
  {
    id: 'F06',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'BX-15 is not retrieved; it is proposed and not a binding instruction',
  },
  {
    id: 'F07',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    expectedHome: {
      instructionId: 'synthetic-page-read',
      home: 'packages/rocket-core/src/capability.ts',
    },
    note: 'the capability instruction points at the code-defined registry',
  },
  {
    id: 'F08',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'pointers name the home; they do not copy the standing-rule text',
  },
  {
    id: 'F09',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'multiple applicable instructions are a successful retrieval, not an error',
  },
  {
    id: 'F10',
    capabilityId: 'synthetic-page-read',
    expectedIds: ['CA-0', 'PS-R', 'synthetic-page-read'],
    note: 'canonical serialization is byte-identical across two retrievals',
  },
  {
    id: 'F11',
    capabilityId: 'report',
    expectedIds: ['CA-0', 'report'],
    note: 'returned instruction ids are sorted',
  },
  {
    id: 'F12',
    capabilityId: 'cancel',
    expectedIds: ['CA-0', 'cancel'],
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
  capabilityVersion = '1',
) {
  const browser = capabilityId === 'synthetic-page-read';
  return retrieveInstructions({
    capabilityId,
    capabilityVersion,
    browser,
    catalog,
    knownCapabilityIds: KNOWN,
    requiredIds: requiredInstructionIds({
      id: capabilityId,
      tools: browser ? ['browser-deterministic'] : [],
    }),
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
      const psr = CORE_INSTRUCTION_CATALOG.find((record) => record.id === 'PS-R');
      if (psr === undefined) {
        throw new Error('PS-R missing');
      }
      const shifted = { ...psr, revision: 'not-the-current-revision' };
      const result = retrieve(
        fixture.capabilityId,
        replaceRecord('PS-R', {
          revision: shifted.revision,
          pin: sha256(instructionCanonicalBody(shifted)),
        }),
      );
      expect(shifted.revision).not.toBe(CURRENT_INSTRUCTION_REVISION);
      expect(result).toEqual({ outcome: 'escalated', failure: 'stale', instructionId: 'PS-R' });
      return;
    }
    if (fixture.id === 'F17') {
      const psr = CORE_INSTRUCTION_CATALOG.find((record) => record.id === 'PS-R');
      if (psr === undefined) {
        throw new Error('PS-R missing');
      }
      const result = retrieve(
        fixture.capabilityId,
        replaceRecord('PS-R', { pointer: `${psr.pointer} extra clause` }),
      );
      expect(result).toEqual({ outcome: 'escalated', failure: 'tampered', instructionId: 'PS-R' });
      return;
    }
    if (fixture.id === 'F18') {
      const result = retrieve(fixture.capabilityId, replaceRecord('CA-0', { home: '  ' }));
      expect(result).toEqual({
        outcome: 'escalated',
        failure: 'unresolvable',
        instructionId: 'CA-0',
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
    expect(result.instructions.map((item) => item.id)).not.toContain('BX-15');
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

  it('rejects a later capability version instead of reusing the version 1 instruction', () => {
    const version1 = retrieve('synthetic-page-read');
    const reused = retrieve('synthetic-page-read', CORE_INSTRUCTION_CATALOG, sha256, '2');
    expect(reused).toEqual({
      outcome: 'escalated',
      failure: 'missing',
      instructionId: 'synthetic-page-read',
    });
    expect(version1.outcome).toBe('retrieved');
    if (version1.outcome !== 'retrieved') return;
    expect(version1.canonical).toContain('"capabilityVersion":"1"');

    const current = CORE_INSTRUCTION_CATALOG.find((record) => record.id === 'synthetic-page-read');
    if (current === undefined) throw new Error('synthetic-page-read missing');
    const shifted = {
      ...current,
      capabilityVersion: '2',
      pointer: 'Capability synthetic-page-read version 2 in the code-defined registry.',
    };
    const version2 = retrieve(
      'synthetic-page-read',
      [
        ...CORE_INSTRUCTION_CATALOG.filter((record) => record.id !== 'synthetic-page-read'),
        { ...shifted, pin: sha256(instructionCanonicalBody(shifted)) },
      ],
      sha256,
      '2',
    );
    expect(version2.outcome).toBe('retrieved');
    if (version2.outcome !== 'retrieved') return;
    expect(
      version2.instructions.find((item) => item.id === 'synthetic-page-read')?.capabilityVersion,
    ).toBe('2');
    expect(version2.canonical).not.toBe(version1.canonical);
    expect(version2.instructions.some((item) => item.pointer === current.pointer)).toBe(false);
  });

  it('withholds the browser standing instruction from report and cancel', () => {
    for (const capabilityId of ['report', 'cancel']) {
      const result = retrieve(capabilityId);
      expect(result.outcome).toBe('retrieved');
      if (result.outcome !== 'retrieved') continue;
      expect(result.instructions.map((item) => item.id)).not.toContain('PS-R');
      expect(result.instructions.map((item) => item.id)).not.toContain('BX-15');
      expect(result.instructions.map((item) => item.id)).toContain('CA-0');
    }
  });

  it('escalates when a required standing instruction is absent', () => {
    const result = retrieve(
      'report',
      CORE_INSTRUCTION_CATALOG.filter((record) => record.id !== 'CA-0'),
    );
    expect(result).toEqual({ outcome: 'escalated', failure: 'missing', instructionId: 'CA-0' });
  });

  it('does not leak a report instruction into another capability or version', () => {
    const probeBody = {
      id: 'leak-probe',
      capabilityId: 'report',
      capabilityVersion: '1',
      audience: 'all' as const,
      home: 'packages/rocket-core/src/capability.ts',
      pointer: 'leak probe',
      revision: CURRENT_INSTRUCTION_REVISION,
      pin: '',
    };
    const probe = { ...probeBody, pin: sha256(instructionCanonicalBody(probeBody)) };
    const catalog = [...CORE_INSTRUCTION_CATALOG, probe];
    const report = retrieve('report', catalog);
    expect(report.outcome).toBe('retrieved');
    if (report.outcome !== 'retrieved') return;
    expect(report.instructions.map((item) => item.id)).toContain('leak-probe');

    for (const capabilityId of ['synthetic-page-read', 'cancel']) {
      const withProbe = retrieve(capabilityId, catalog);
      const clean = retrieve(capabilityId);
      expect(withProbe.outcome).toBe('retrieved');
      expect(clean.outcome).toBe('retrieved');
      if (withProbe.outcome !== 'retrieved' || clean.outcome !== 'retrieved') continue;
      const ids = withProbe.instructions.map((item) => item.id);
      expect(ids).not.toContain('leak-probe');
      expect(ids).not.toContain('report');
      const assembledProbe = assembleContext({
        capabilityId,
        capabilityVersion: '1',
        instructions: withProbe.instructions,
      });
      const assembledClean = assembleContext({
        capabilityId,
        capabilityVersion: '1',
        instructions: clean.instructions,
      });
      expect(assembledProbe).toBe(assembledClean);
      expect(sha256(assembledProbe)).toBe(sha256(assembledClean));
    }

    const versionTwoBody = { ...probeBody, capabilityVersion: '2' };
    const versionTwo = {
      ...versionTwoBody,
      pin: sha256(instructionCanonicalBody(versionTwoBody)),
    };
    const reportVersionOne = retrieve('report', [...CORE_INSTRUCTION_CATALOG, versionTwo]);
    expect(reportVersionOne.outcome).toBe('retrieved');
    if (reportVersionOne.outcome !== 'retrieved') return;
    expect(reportVersionOne.instructions.map((item) => item.id)).not.toContain('leak-probe');
  });
});
