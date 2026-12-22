import { describe, expect, it } from 'vitest';
import { LIVENESS_STALE_MS } from '@aicaa/rocket-core';
import {
  classifyExecutionAvailability,
  EXECUTION_COMPUTER_STOPPED,
  EXECUTION_HOST_ENGINE,
  WAITING_FOR_EXECUTION_COMPUTER,
  type LivenessSnapshot,
} from '@/lib/core/execution-availability';

const ORG = 'org_owner';
const OTHER = 'org_other';
const NOW = 1_000_000;

function host(overrides: Partial<LivenessSnapshot> = {}): LivenessSnapshot {
  return {
    workerId: 'worker_a',
    recordedAtMs: NOW - 10_000,
    gracefulStopAtMs: null,
    organizationId: ORG,
    ...overrides,
  };
}

describe('execution availability classification', () => {
  it('leaves a live execution-host request on the existing working copy', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: null,
        hosts: [host()],
      }),
    ).toBeNull();
  });

  it('shows waiting when the applicable host heartbeat is older than 90 seconds', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: null,
        hosts: [host({ recordedAtMs: NOW - LIVENESS_STALE_MS - 1 })],
      }),
    ).toEqual(WAITING_FOR_EXECUTION_COMPUTER);
  });

  it('shows waiting when this organization has no heartbeat row', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'pending',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: null,
        hosts: [],
      }),
    ).toEqual(WAITING_FOR_EXECUTION_COMPUTER);
  });

  it('ignores a fresh heartbeat that belongs to another organization', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: null,
        hosts: [host({ organizationId: OTHER, workerId: 'worker_other' })],
      }),
    ).toEqual(WAITING_FOR_EXECUTION_COMPUTER);
  });

  it('uses the leased host, not another live worker in the same organization', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: 'worker_a',
        hosts: [
          host({ workerId: 'worker_a', recordedAtMs: NOW - LIVENESS_STALE_MS - 1 }),
          host({ workerId: 'worker_b' }),
        ],
      }),
    ).toEqual(WAITING_FOR_EXECUTION_COMPUTER);
  });

  it('treats an organization stop as intentional even while the worker still heartbeats', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: true,
        leaseOwner: 'worker_a',
        hosts: [host()],
      }),
    ).toEqual(EXECUTION_COMPUTER_STOPPED);
  });

  it('treats a graceful stop as intentional even while the heartbeat is fresh', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: false,
        leaseOwner: 'worker_a',
        hosts: [host({ gracefulStopAtMs: NOW - 1_000 })],
      }),
    ).toEqual(EXECUTION_COMPUTER_STOPPED);
  });

  it('does not change relay turns or settled requests', () => {
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'running',
        engine: 'g1-relay',
        orgStopped: false,
        leaseOwner: null,
        hosts: [],
      }),
    ).toBeNull();
    expect(
      classifyExecutionAvailability({
        nowMs: NOW,
        organizationId: ORG,
        requestStatus: 'completed',
        engine: EXECUTION_HOST_ENGINE,
        orgStopped: true,
        leaseOwner: null,
        hosts: [],
      }),
    ).toBeNull();
  });
});
