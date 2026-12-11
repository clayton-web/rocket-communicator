import type { EventEmitter } from 'node:events';
import { splitHttpRequest, type ParsedRequest } from './http-message.js';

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

export type QueuedRequest = ParsedRequest | 'too-large' | 'bad-framing';

/**
 * Read requests off one connection. Closing in the same turn as the response
 * drops a POST Chromium has already written, and the browser reports Failed
 * to fetch. The close waits until the next turn. Bytes that arrive before
 * that, and every request already buffered, are answered first. The socket
 * then closes, which is what a one-request probe waits for.
 */
export function createRequestQueue(handlers: {
  onRequest: (request: QueuedRequest, done: () => void) => void;
  onClose: () => void;
  schedule?: (run: () => void) => void;
}): {
  push(chunk: Buffer): void;
  /** The client has half-closed. Remaining buffered requests are still answered. */
  clientEnded(): void;
  /** Stop reading. Used by the one-shot live bridge, which closes the socket itself. */
  seal(): void;
} {
  let buffer = Buffer.alloc(0);
  let busy = false;
  let sealed = false;
  let clientEnded = false;
  let generation = 0;
  const schedule = handlers.schedule ?? setImmediate;
  const armClose = (): void => {
    const token = ++generation;
    schedule(() => {
      if (token !== generation || sealed || busy) return;
      if (buffer.length > 0) {
        pump();
        return;
      }
      sealed = true;
      handlers.onClose();
    });
  };
  const finish = (): void => {
    busy = false;
    if (sealed) return;
    if (buffer.length > 0) {
      pump();
      return;
    }
    if (clientEnded) {
      sealed = true;
      handlers.onClose();
      return;
    }
    armClose();
  };
  const pump = (): void => {
    if (busy || sealed) return;
    const split = splitHttpRequest(buffer);
    if (split === null) return;
    buffer = Buffer.from(split.rest);
    busy = true;
    handlers.onRequest(split.request, finish);
  };
  return {
    push(chunk: Buffer): void {
      if (sealed) return;
      generation += 1;
      buffer = Buffer.concat([buffer, chunk]);
      pump();
    },
    clientEnded(): void {
      clientEnded = true;
      generation += 1;
      if (!busy && buffer.length === 0 && !sealed) {
        sealed = true;
        handlers.onClose();
      }
    },
    seal(): void {
      sealed = true;
      generation += 1;
    },
  };
}

export function bindCheckedSocket(
  socket: EventEmitter & { destroy(): void },
  handlers: {
    onData: (chunk: Buffer) => void;
    onError: (code: string) => void;
    /**
     * True once the response bytes are queued. Chromium often RSTs a
     * close-delimited connection; destroying the socket then drops the
     * response and the browser reports Failed to fetch. A second request
     * that was already buffered is answered by the gate before that close.
     */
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
