import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Repeated transient database failures (sleep/wake correction).
 *
 * Each transient failure exits the process, so the count must survive restarts.
 * The log is a small JSON file of timestamps owned by the worker user. It is not
 * a stop record: nothing here reads, writes or clears execution_org_stop,
 * graceful_stop_at or the host stop file.
 */
export interface TransientFailureLog {
  /**
   * Record one transient failure at nowMs and return how many failures fall in
   * the window ending at nowMs (including this one). Throws if it cannot record.
   */
  record(nowMs: number): Promise<number>;
}

export const TRANSIENT_FAILURE_LIMIT = 5;
export const TRANSIENT_FAILURE_WINDOW_MS = 10 * 60_000;

/** Default location: the worker user's home (/home/rocket in the guest). */
export function defaultTransientFailureFile(env: NodeJS.ProcessEnv = process.env): string {
  const home =
    (env.HOME && env.HOME.length > 0 ? env.HOME : null) ??
    (env.USERPROFILE && env.USERPROFILE.length > 0 ? env.USERPROFILE : null) ??
    '/home/rocket';
  return path.join(home, '.local', 'state', 'rocket', 'transient-db-failures.json');
}

export function fileTransientFailureLog(
  file: string,
  windowMs: number = TRANSIENT_FAILURE_WINDOW_MS,
): TransientFailureLog {
  return {
    async record(nowMs: number): Promise<number> {
      let prior: number[] = [];
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (
          !Array.isArray(parsed) ||
          !parsed.every((v) => typeof v === 'number' && Number.isFinite(v))
        ) {
          // A corrupt log cannot prove the failures are few: fail closed.
          throw new Error('transient_log_corrupt');
        }
        prior = parsed as number[];
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const kept = [...prior, nowMs].filter(
        (at) => at > nowMs - windowMs && at <= nowMs + windowMs,
      );
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = file + '.tmp';
      writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 });
      renameSync(tmp, file);
      return kept.filter((at) => at > nowMs - windowMs).length;
    },
  };
}

/** In-memory log for tests and for hosts without a file. */
export function memoryTransientFailureLog(
  windowMs: number = TRANSIENT_FAILURE_WINDOW_MS,
): TransientFailureLog & { entries: number[] } {
  const entries: number[] = [];
  return {
    entries,
    async record(nowMs: number): Promise<number> {
      entries.push(nowMs);
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (entries[i]! <= nowMs - windowMs) entries.splice(i, 1);
      }
      return entries.length;
    },
  };
}
