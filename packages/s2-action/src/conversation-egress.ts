import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { connect, type Socket } from 'node:net';
import { Readable } from 'node:stream';
import { checkServerIdentity } from 'node:tls';
import { addressProblem, loadNetworkDeny, normalizeIp } from './destinations.js';
import { assessStep6Browse } from './step6-browse.js';

/** Only trusted code supplies these dependency seams, never tool arguments. */
type Resolver = (host: string) => Promise<readonly string[]>;
type Dial = (ip: string, family: 4 | 6) => Socket;
const resolveHost: Resolver = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((answer) => answer.address);

export class ConversationDestinationRefused extends Error {
  constructor() {
    super('conversation-destination-refused');
    this.name = 'ConversationDestinationRefused';
  }
}

/** Check every DNS answer, then connect to the selected IP without resolving again. */
export async function resolveConversationDestination(
  url: string,
  resolve: Resolver = resolveHost,
  authorizedSourceHosts: readonly string[] = [],
): Promise<{ host: string; ip: string; family: 4 | 6 }> {
  if (!assessStep6Browse(url, authorizedSourceHosts).ok) throw new ConversationDestinationRefused();
  const host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let addresses: readonly string[];
  try {
    addresses = await Promise.race([
      resolve(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ConversationDestinationRefused()), 5_000);
      }),
    ]);
  } catch {
    throw new ConversationDestinationRefused();
  } finally {
    clearTimeout(timer);
  }
  const policy = loadNetworkDeny();
  const answers = addresses.map(normalizeIp);
  if (!answers.length || answers.some((answer) => !answer || addressProblem(answer.ip, policy))) {
    throw new ConversationDestinationRefused();
  }
  const selected = answers[0]!;
  return { host, ip: selected.ip, family: selected.family === 'ipv4' ? 4 : 6 };
}

/**
 * Production read_page transport. No cookie/auth headers, proxy, or automatic redirects.
 * TLS validates the requested hostname while the socket connects to the checked IP.
 */
export async function fetchConversationPage(
  url: string,
  init: { method: string; signal: AbortSignal },
  authorizedSourceHosts: readonly string[] = [],
) {
  if (init.method !== 'GET' || init.signal.aborted) throw new ConversationDestinationRefused();
  const destination = await resolveConversationDestination(url, undefined, authorizedSourceHosts);
  if (init.signal.aborted) throw new ConversationDestinationRefused();
  const parsed = new URL(url);
  return new Promise<{
    status: number;
    headers: Headers;
    body: ReadableStream<Uint8Array>;
  }>((fulfill, reject) => {
    const req = request(
      {
        hostname: destination.ip,
        family: destination.family,
        port: 443,
        servername: destination.host,
        checkServerIdentity: (_host, cert) => checkServerIdentity(destination.host, cert),
        rejectUnauthorized: true,
        path: parsed.pathname + parsed.search,
        method: 'GET',
        headers: { Host: destination.host, 'Accept-Encoding': 'identity' },
        agent: false,
        signal: init.signal,
      },
      (response) => {
        const headers = new Headers();
        try {
          for (let i = 0; i < response.rawHeaders.length; i += 2) {
            headers.append(response.rawHeaders[i]!, response.rawHeaders[i + 1]!);
          }
        } catch {
          response.destroy();
          reject(new Error('invalid-response-headers'));
          return;
        }
        const encoding = headers.get('content-encoding');
        if (encoding && encoding.toLowerCase() !== 'identity') {
          response.destroy();
          reject(new Error('unsupported-content-encoding'));
          return;
        }
        fulfill({
          status: response.statusCode ?? 500,
          headers,
          body: Readable.toWeb(response) as ReadableStream<Uint8Array>,
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * Ephemeral loopback HTTPS CONNECT guard for Chromium. The browser keeps normal TLS
 * and cookie semantics; the guard permits only public, pinned HTTPS destinations.
 * This also covers new destination tunnels opened on redirects that Playwright misses.
 * It does not decrypt TLS or claim to classify a redirect's encrypted URL path.
 */
export async function startConversationProxy(
  options: {
    resolve?: Resolver;
    dial?: Dial;
    authorizedSourceHosts?: readonly string[];
  } = {},
) {
  const username = 'rocket';
  const password = randomBytes(24).toString('hex');
  const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  const sockets = new Set<Socket>();
  let closed = false;
  const server = createServer((_request, response) => {
    response.writeHead(403, { Connection: 'close' }).end();
  });
  server.maxConnections = 64;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('connect', (incoming, stream, head) => {
    const client = stream as Socket;
    client.on('error', () => client.destroy());
    client.setTimeout(60_000, () => client.destroy());
    if (incoming.headers['proxy-authorization'] !== authorization) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Rocket"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
      return;
    }
    const authority = incoming.url ?? '';
    // CONNECT must be an ordinary DNS name at 443, not a URL, literal, or other port.
    if (!/^[A-Za-z0-9.-]+:443$/.test(authority)) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    void resolveConversationDestination(
      'https://' + authority,
      options.resolve,
      options.authorizedSourceHosts,
    )
      .then(({ ip, family }) => {
        if (closed || client.destroyed) return;
        const upstream = options.dial
          ? options.dial(ip, family)
          : connect({ host: ip, port: 443, family });
        sockets.add(upstream);
        upstream.once('close', () => {
          sockets.delete(upstream);
          client.destroy();
        });
        client.once('close', () => upstream.destroy());
        upstream.on('error', () => {
          upstream.destroy();
          client.destroy();
        });
        upstream.setTimeout(60_000, () => upstream.destroy());
        upstream.once('connect', () => {
          if (closed || client.destroyed) {
            upstream.destroy();
            return;
          }
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length) upstream.write(head);
          client.pipe(upstream);
          upstream.pipe(client);
        });
      })
      .catch(() => {
        if (!client.destroyed)
          client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      });
  });
  await new Promise<void>((fulfill, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      fulfill();
    });
  });
  server.on('error', () => {
    closed = true;
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('conversation-proxy-unavailable');
  }
  return {
    server: 'http://127.0.0.1:' + address.port,
    username,
    password,
    async close() {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((fulfill) => server.close(() => fulfill()));
    },
  };
}
