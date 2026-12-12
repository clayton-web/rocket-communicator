import { createServer, connect, type Server, type Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  bindCheckedSocket,
  bindGateServer,
  createRequestQueue,
  releaseEffect,
} from '../src/gate-socket.js';
import { splitHttpRequest } from '../src/http-message.js';
import { armTicket, decide, issueTicket } from '../src/tickets.js';

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      resolve(address.port);
    });
  });
}

describe('pipelined gate requests', () => {
  it('keeps a second request that arrived before the first response', () => {
    const first = 'GET /form HTTP/1.1\r\nHost: gate\r\nContent-Length: 0\r\n\r\n';
    const second = 'POST /submit HTTP/1.1\r\nHost: gate\r\nContent-Length: 4\r\n\r\nbody';
    const split = splitHttpRequest(Buffer.from(first + second, 'latin1'));
    expect(split?.request).toMatchObject({ method: 'GET', target: '/form' });
    const next = split ? splitHttpRequest(split.rest) : null;
    expect(next?.request).toMatchObject({ method: 'POST', target: '/submit' });
    expect(next?.rest.length).toBe(0);
  });

  it('closes on the next turn, after a request that was already queued', () => {
    const seen: string[] = [];
    let closed = false;
    const pending: Array<() => void> = [];
    const queue = createRequestQueue({
      schedule: (run) => {
        pending.push(run);
      },
      onRequest: (request, done) => {
        if (request === 'too-large' || request === 'bad-framing') return;
        seen.push(request.target);
        done();
      },
      onClose: () => {
        closed = true;
      },
    });
    queue.push(
      Buffer.from('GET /form HTTP/1.1\r\nHost: gate\r\nContent-Length: 0\r\n\r\n', 'latin1'),
    );
    expect(closed).toBe(false);
    pending.shift()?.();
    expect(closed).toBe(true);
    closed = false;
    const later = createRequestQueue({
      schedule: (run) => {
        pending.push(run);
      },
      onRequest: (request, done) => {
        if (request === 'too-large' || request === 'bad-framing') return;
        seen.push(request.target);
        done();
      },
      onClose: () => {
        closed = true;
      },
    });
    later.push(
      Buffer.from('GET /form HTTP/1.1\r\nHost: gate\r\nContent-Length: 0\r\n\r\n', 'latin1'),
    );
    later.push(
      Buffer.from('POST /submit HTTP/1.1\r\nHost: gate\r\nContent-Length: 4\r\n\r\nbody', 'latin1'),
    );
    expect(seen).toEqual(['/form', '/form', '/submit']);
    expect(closed).toBe(false);
    while (pending.length > 0) pending.shift()?.();
    expect(closed).toBe(true);
  });

  it('answers a request that arrives after the previous response', () => {
    const seen: string[] = [];
    let closed = false;
    const queue = createRequestQueue({
      onRequest: (request, done) => {
        if (request === 'too-large' || request === 'bad-framing') return;
        seen.push(request.target);
        done();
      },
      onClose: () => {
        closed = true;
      },
    });
    queue.push(
      Buffer.from('GET /form HTTP/1.1\r\nHost: gate\r\nContent-Length: 0\r\n\r\n', 'latin1'),
    );
    expect(seen).toEqual(['/form']);
    expect(closed).toBe(false);
    queue.push(
      Buffer.from('POST /submit HTTP/1.1\r\nHost: gate\r\nContent-Length: 4\r\n\r\nbody', 'latin1'),
    );
    expect(seen).toEqual(['/form', '/submit']);
    expect(closed).toBe(false);
    queue.clientEnded();
    expect(closed).toBe(true);
  });

  it('does not reset a socket after its response is queued', () => {
    const socket = new EventEmitter() as EventEmitter & { destroy(): void };
    let destroyed = false;
    socket.destroy = () => {
      destroyed = true;
    };
    let committed = false;
    bindCheckedSocket(socket, {
      responseCommitted: () => committed,
      onData: () => undefined,
      onError: () => undefined,
    });
    socket.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    expect(destroyed).toBe(true);
    destroyed = false;
    committed = true;
    socket.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    expect(destroyed).toBe(false);
  });
});

describe('gate socket errors', () => {
  it('closes a reset connection, stays up, and does not double-dispatch', async () => {
    const openSockets = new Set<Socket>();
    const effects: string[] = [];
    const tickets = new Map();
    issueTicket(tickets, { id: 'abcdef0123456789', digest: 'digest-a', expiresAt: 9_000 });
    armTicket(tickets, { id: 'abcdef0123456789', digest: 'digest-a', nonce: 'nonce-a' });
    const server = createServer((socket) => {
      openSockets.add(socket);
      socket.on('close', () => openSockets.delete(socket));
      const slot = { sent: 0 };
      let buffer = '';
      let handled = false;
      bindCheckedSocket(socket, {
        responseCommitted: () => false,
        onError: () => undefined,
        onData: (chunk) => {
          if (handled) return;
          buffer += chunk.toString();
          if (!buffer.includes('\r\n\r\n')) return;
          handled = true;
          const allowed = decide(tickets, {
            digest: buffer.includes('nonce-a') ? 'digest-a' : 'other',
            nonce: buffer.includes('nonce-a') ? 'nonce-a' : null,
            now: 1_000,
          }).allow;
          if (!releaseEffect(slot, allowed)) {
            socket.end();
            return;
          }
          effects.push(buffer);
          socket.end('ok');
        },
      });
    });
    const serverErrors: string[] = [];
    bindGateServer(server, (code) => {
      serverErrors.push(code);
    });
    const port = await listen(server);
    const open = (payload: string, reset: boolean): Promise<void> =>
      new Promise((resolve, reject) => {
        let stage = 'start';
        const timer = setTimeout(
          () => reject(new Error(`timed out at ${stage}: ${payload}`)),
          2_000,
        );
        const finish = () => {
          clearTimeout(timer);
          resolve();
        };
        const socket: Socket = connect(port, '127.0.0.1', () => {
          stage = 'connected';
          socket.write(payload);
          if (reset) socket.destroy();
          stage = reset ? 'destroyed' : 'wrote';
        });
        socket.on('close', finish);
        socket.on('error', finish);
        socket.on('end', finish);
      });
    try {
      await open('POST /submit HTTP/1.1\r\n', true);
      expect(effects).toEqual([]);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('allowed request timed out')), 2_000);
        const socket = connect(port, '127.0.0.1', () => {
          socket.write('POST /submit HTTP/1.1\r\nx-s2-dispatch: nonce-a\r\n\r\n');
        });
        const finish = () => {
          clearTimeout(timer);
          resolve();
        };
        socket.on('data', () => {
          socket.write('POST /submit HTTP/1.1\r\nx-s2-dispatch: nonce-a\r\n\r\n');
          socket.destroy();
        });
        socket.on('close', finish);
        socket.on('error', finish);
      });
      expect(effects).toHaveLength(1);
      await open('POST /submit HTTP/1.1\r\n\r\n', false);
      expect(effects).toHaveLength(1);
      expect(releaseEffect({ sent: 0 }, false)).toBe(false);
      expect(releaseEffect({ sent: 1 }, true)).toBe(false);
      server.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
      expect(serverErrors).toEqual(['ECONNRESET']);
      expect(server.listening).toBe(true);
    } finally {
      for (const socket of openSockets) socket.destroy();
      server.close();
    }
  }, 10_000);
});
