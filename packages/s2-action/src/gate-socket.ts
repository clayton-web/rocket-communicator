import type { EventEmitter } from 'node:events';

export interface EffectSlot {
  sent: number;
}

/**
 * An effect is released once, and only when the normal gate checks allowed it.
 * A socket error must not call this.
 */
export function releaseEffect(slot: EffectSlot, allowed: boolean): boolean {
  if (!allowed) return false;
  if (slot.sent !== 0) return false;
  slot.sent += 1;
  return true;
}

export function bindCheckedSocket(
  socket: EventEmitter & { destroy(): void },
  handlers: {
    onData: (chunk: Buffer) => void;
    onError: (code: string) => void;
    /** True once a full response has been queued. A later reset must not discard it. */
    responseCommitted: () => boolean;
  },
): void {
  socket.on('error', (error: NodeJS.ErrnoException) => {
    handlers.onError(error?.code ?? 'error');
    if (handlers.responseCommitted()) return;
    try {
      socket.destroy();
    } catch {
      // already closed
    }
  });
  socket.on('data', (chunk: Buffer) => {
    handlers.onData(chunk);
  });
}

export function bindGateServer(server: EventEmitter, onError: (code: string) => void): void {
  server.on('error', (error: NodeJS.ErrnoException) => {
    onError(error?.code ?? 'error');
  });
}
