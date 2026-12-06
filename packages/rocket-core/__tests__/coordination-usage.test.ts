import { describe, expect, it } from 'vitest';
import { buildUsageRows } from '../src/usage.js';

const input = {
  requestId: 'cr_1',
  capabilityId: 'synthetic-page-read',
  capabilityVersion: '1',
  organizationId: 'org_test_123',
  actorId: 'owner-1',
  durationMs: 40,
  steps: 3,
};

describe('coordination usage', () => {
  it('builds attributed rows for an execution', () => {
    const rows = buildUsageRows(input);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.requestId).toBe('cr_1');
      expect(row.capabilityId).toBe('synthetic-page-read');
      expect(row.capabilityVersion).toBe('1');
      expect(row.organizationId).toBe('org_test_123');
      expect(row.actorId).toBe('owner-1');
    }
    expect(rows.map((row) => row.kind)).toEqual(['browser_seconds', 'steps', 'tokens', 'cost']);
    expect(rows[0]).toMatchObject({ quantity: 0.04, unit: 's', measurementClass: 'estimated' });
    expect(rows[1]).toMatchObject({ quantity: 3, unit: 'count', measurementClass: 'estimated' });
    expect(rows[2]).toMatchObject({ quantity: null, measurementClass: 'unavailable' });
    expect(rows[3]).toMatchObject({
      quantity: null,
      costAmount: null,
      measurementClass: 'unavailable',
    });
  });

  it('still builds rows when the execution failed before taking a step', () => {
    const rows = buildUsageRows({ ...input, durationMs: 0, steps: 0 });
    expect(rows).toHaveLength(4);
    expect(rows[0]?.quantity).toBe(0);
    expect(rows[1]?.quantity).toBe(0);
    expect(rows.every((row) => row.capabilityId === 'synthetic-page-read')).toBe(true);
  });
});
