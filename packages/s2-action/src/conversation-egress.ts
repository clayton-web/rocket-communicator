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

type PinnedDestination = { host: string; ip: string; family: 4 | 6 };

/** Check every DNS answer before dialing any address, once per lookup. */
async function resolveConversationAddresses(
  url: string,
  resolve: Resolver = resolveHost,
  authorizedSourceHosts: readonly string[] = [],
) {
  if (!assessStep6Browse(url, authorizedSourceHosts).ok) throw new ConversationDestinationRefused();
  return resolvePinnedAddresses(new URL(url).hostname.toLowerCase().replace(/\.+$/, ''), resolve);
}

export async function resolveConversationDestination(
  url: string,
  resolve: Resolver = resolveHost,
  authorizedSourceHosts: readonly string[] = [],
): Promise<PinnedDestination> {
  return (await resolveConversationAddresses(url, resolve, authorizedSourceHosts))[0]!;
}

async function resolvePinnedAddresses(
  host: string,
  resolve: Resolver,
): Promise<PinnedDestination[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let addresses: readonly string[];
  try {
    addresses = await Promise.race([
      resolve(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('conversation-dns-timeout')), 5_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  const policy = loadNetworkDeny();
  const answers = addresses.map(normalizeIp);
  // Never fall back to a subset of mixed allowed/refused DNS answers.
  if (!answers.length || answers.some((answer) => !answer || addressProblem(answer.ip, policy))) {
    throw new ConversationDestinationRefused();
  }
  return answers.map((answer) => ({
    host,
    ip: answer!.ip,
    family: answer!.family === 'ipv4' ? 4 : 6,
  }));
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
  const destinations = await resolveConversationAddresses(url, undefined, authorizedSourceHosts);
  const parsed = new URL(url);
  let lastError: unknown;
  for (const destination of destinations) {
    if (init.signal.aborted) throw new ConversationDestinationRefused();
    try {
      return await requestPinnedPage(parsed, destination, init.signal);
    } catch (error) {
      if (
        init.signal.aborted ||
        error instanceof ConversationDestinationRefused ||
        (error instanceof Error &&
          ['invalid-response-headers', 'unsupported-content-encoding'].includes(error.message))
      )
        throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error('conversation-unreachable');
}

function requestPinnedPage(parsed: URL, destination: PinnedDestination, signal: AbortSignal) {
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
        headers: {
          Host: destination.host,
          'Accept-Encoding': 'identity',
          'User-Agent': 'RocketCore/1.0',
        },
        agent: false,
        signal,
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
    req.setTimeout(5_000, () => req.destroy(new Error('conversation-connect-timeout')));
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
type ProxyDependencies = { resolve?: Resolver; dial?: Dial };

export function startConversationProxy(
  options: ProxyDependencies & { authorizedSourceHosts?: readonly string[] } = {},
) {
  return startPinnedProxy(
    (url) => resolveConversationAddresses(url, options.resolve, options.authorizedSourceHosts),
    options.dial,
  );
}

const MESSAGES_BASE_HOSTS = [
  'messages.google.com',
  'www.gstatic.com',
  'ssl.gstatic.com',
  'instantmessaging-pa.clients6.google.com',
  'instantmessaging-pa.googleapis.com',
  'instantmessaging-pa-jms-us.clients6.google.com',
  'people-pa.clients6.google.com',
] as const;

/** Only the fixed, verified/reviewed exact transport and static hosts. */
export function messagesNetworkHosts(value: string | undefined): ReadonlySet<string> | null {
  const hosts = new Set<string>(MESSAGES_BASE_HOSTS);
  for (const raw of (value ?? '').split(',')) {
    const host = raw.trim().toLowerCase();
    if (!host) continue;
    if (!hosts.has(host)) return null;
  }
  return hosts;
}

export function messagesNetworkUrl(url: string, hosts: ReadonlySet<string>): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'wss:') &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      hosts.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function messagesBlockedHostLogger() {
  const seen = new Set<string>();
  return (url: string) => {
    try {
      const host = new URL(url).hostname;
      if (!/^[a-z0-9.-]{1,253}$/.test(host) || seen.has(host) || seen.size >= 16) return;
      seen.add(host);
      // Host only; never URL, path, query, credentials, cookies, message or page data.
      console.warn('messages-network-host-blocked: ' + host);
    } catch {
      /* malformed URL: do not log it */
    }
  };
}

export function startMessagesProxy(hosts: ReadonlySet<string>, options: ProxyDependencies = {}) {
  // Re-validate at the transport boundary; an arbitrary callback cannot disable the deny rules.
  const allowed = messagesNetworkHosts([...hosts].join(','));
  if (!allowed) throw new ConversationDestinationRefused();
  const logBlocked = messagesBlockedHostLogger();
  return startPinnedProxy(async (url) => {
    if (!messagesNetworkUrl(url, allowed)) {
      logBlocked(url);
      throw new ConversationDestinationRefused();
    }
    return resolvePinnedAddresses(new URL(url).hostname, options.resolve ?? resolveHost);
  }, options.dial);
}

async function startPinnedProxy(
  resolveDestination: (url: string) => Promise<readonly PinnedDestination[]>,
  dial?: Dial,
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
    void resolveDestination('https://' + authority)
      .then((destinations) => {
        let index = 0;
        function attempt() {
          if (closed || client.destroyed) return;
          const destination = destinations[index++];
          if (!destination) {
            client.end(
              'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
            );
            return;
          }
          const { ip, family } = destination;
          let upstream: Socket;
          try {
            upstream = dial ? dial(ip, family) : connect({ host: ip, port: 443, family });
          } catch {
            attempt();
            return;
          }
          sockets.add(upstream);
          let established = false;
          const closeUpstream = () => upstream.destroy();
          client.once('close', closeUpstream);
          upstream.once('close', () => {
            sockets.delete(upstream);
            client.removeListener('close', closeUpstream);
            if (established) client.destroy();
            else attempt();
          });
          upstream.on('error', () => upstream.destroy());
          // Fall back only before giving Chromium a successful CONNECT.
          upstream.setTimeout(5_000, () => upstream.destroy());
          upstream.once('connect', () => {
            if (closed || client.destroyed) {
              upstream.destroy();
              return;
            }
            established = true;
            upstream.setTimeout(60_000);
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length) upstream.write(head);
            client.pipe(upstream);
            upstream.pipe(client);
          });
        }
        attempt();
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
