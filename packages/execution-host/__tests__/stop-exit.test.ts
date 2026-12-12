import { describe, expect, it } from 'vitest';
import { exitStatusForReport, ORG_STOP_EXIT_STATUS } from '../src/cli.js';
import type { HostReport } from '../src/worker.js';

function report(halted: boolean): HostReport {
  return {
    durable: true,
    slots: 1,
    launches: [],
    usage: [],
    redirects: [],
    reasons: {},
    tasks: [],
    dispatches: [],
    halted,
    graceful: halted,
    stopWriteError: null,
  };
}

describe('stop exit status', () => {
  it('uses 77 when a stop halted the worker, so systemd does not restart it', () => {
    expect(ORG_STOP_EXIT_STATUS).toBe(77);
    expect(exitStatusForReport(report(true))).toBe(77);
  });

  it('uses 0 when the worker was not stopped', () => {
    expect(exitStatusForReport(report(false))).toBe(0);
  });
});
