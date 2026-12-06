import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_KINDS,
  CORE_CAPABILITY_REGISTRY,
  MS_A_BUDGET,
  SYNTHETIC_PAGE_READ_CAPABILITY,
  type AgentCapability,
} from '../src/index.js';
import { selectCapability } from '../src/selection.js';

describe('coordination registry', () => {
  it('registers synthetic-page-read, report, and cancel and no ai entry', () => {
    expect(CAPABILITY_KINDS).toEqual(['deterministic', 'ai']);
    expect(CORE_CAPABILITY_REGISTRY.map((entry) => entry.id)).toEqual([
      'synthetic-page-read',
      'report',
      'cancel',
    ]);
    expect(CORE_CAPABILITY_REGISTRY.every((entry) => entry.kind === 'deterministic')).toBe(true);
    expect(CORE_CAPABILITY_REGISTRY.some((entry) => entry.kind === 'ai')).toBe(false);
    expect(SYNTHETIC_PAGE_READ_CAPABILITY.budget).toEqual(MS_A_BUDGET);
    expect(SYNTHETIC_PAGE_READ_CAPABILITY.budget.maxAiTokens).toBe(0);
    expect(SYNTHETIC_PAGE_READ_CAPABILITY.permittedOrigins).toEqual([
      'http://127.0.0.1',
      'http://localhost',
    ]);
  });

  it('selects a known enabled capability deterministically', () => {
    const first = selectCapability(CORE_CAPABILITY_REGISTRY, 'synthetic-page-read', '1');
    const second = selectCapability(CORE_CAPABILITY_REGISTRY, 'synthetic-page-read', '1');
    expect(first).toEqual(second);
    expect(first).toEqual({ outcome: 'selected', capability: SYNTHETIC_PAGE_READ_CAPABILITY });
  });

  it('fails closed for an unknown capability', () => {
    expect(selectCapability(CORE_CAPABILITY_REGISTRY, 'not-a-capability', '1')).toEqual({
      outcome: 'refused',
      failure: 'unknown',
    });
  });

  it('fails closed for a disabled capability', () => {
    const disabled: AgentCapability = { ...SYNTHETIC_PAGE_READ_CAPABILITY, enabled: false };
    expect(selectCapability([disabled], 'synthetic-page-read', '1')).toEqual({
      outcome: 'refused',
      failure: 'disabled',
    });
  });

  it('fails closed for a duplicate capability', () => {
    const duplicate: AgentCapability = { ...SYNTHETIC_PAGE_READ_CAPABILITY };
    expect(
      selectCapability([SYNTHETIC_PAGE_READ_CAPABILITY, duplicate], 'synthetic-page-read', '1'),
    ).toEqual({ outcome: 'refused', failure: 'duplicate' });
  });

  it('accepts kind ai on a capability without adding one to the registry', () => {
    const ai: AgentCapability = {
      ...SYNTHETIC_PAGE_READ_CAPABILITY,
      id: 'future-ai',
      kind: 'ai',
      enabled: true,
    };
    expect(selectCapability([ai], 'future-ai', '1')).toEqual({
      outcome: 'selected',
      capability: ai,
    });
    expect(CORE_CAPABILITY_REGISTRY.map((entry) => entry.kind)).not.toContain('ai');
  });
});
