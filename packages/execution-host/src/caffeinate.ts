import { spawn } from 'node:child_process';

import { pathOnlyEnv } from './env.js';

export interface WakeHandle {
  kill(signal?: NodeJS.Signals): void;
}

export interface WakeLock {
  acquire(taskId: string): void;
  release(taskId: string): void;
  active(): readonly string[];
}

/**
 * Holds the Mac awake only while at least one task is running.
 * Off macOS this records the task set and does not spawn anything.
 * Tests inject `spawnProcess` so the real `caffeinate` binary is never required.
 */
export function createWakeLock(input?: {
  readonly platform?: NodeJS.Platform;
  readonly spawnProcess?: (
    command: string,
    args: readonly string[],
    env: Readonly<Record<string, string>>,
  ) => WakeHandle;
}): WakeLock {
  const platform = input?.platform ?? process.platform;
  const held = new Set<string>();
  let child: WakeHandle | null = null;

  function start(): void {
    if (platform !== 'darwin' || child) return;
    const env = pathOnlyEnv(process.env);
    const spawnProcess =
      input?.spawnProcess ??
      ((command: string, args: readonly string[], childEnv: Readonly<Record<string, string>>) => {
        const proc = spawn(command, [...args], { stdio: 'ignore', env: childEnv });
        return { kill: (signal) => proc.kill(signal) };
      });
    child = spawnProcess('caffeinate', ['-i'], env);
  }

  return {
    acquire(taskId) {
      held.add(taskId);
      start();
    },
    release(taskId) {
      held.delete(taskId);
      if (held.size === 0 && child) {
        child.kill('SIGTERM');
        child = null;
      }
    },
    active() {
      return [...held];
    },
  };
}
