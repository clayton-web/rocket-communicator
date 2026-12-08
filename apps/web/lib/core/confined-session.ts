import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  createServer,
  request as forwardRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

import { BROWSER_ACTION_TIMEOUT_MS } from '@/lib/core/rules';
import {
  EffectWithheld,
  UnattributedEffect,
  type ApprovedDispatch,
  type BrowserObservation,
  type BrowserSession,
  type DispatchResult,
  type FormValue,
} from './ai-browser-adapter';
import type { PlannerAction, PlannerElement } from '@/lib/core/rules';

type PlaywrightBrowser = import('playwright-core').Browser;
type PlaywrightContext = import('playwright-core').BrowserContext;
type PlaywrightPage = import('playwright-core').Page;
type PlaywrightRequest = import('playwright-core').Request;

export type SessionAudit =
  | { readonly kind: 'listed'; readonly entryId: string }
  | {
      readonly kind: 'refused';
      readonly layer: string;
      readonly reason: string;
      readonly resource: string;
      readonly methodClass: string;
      readonly ref: string;
    };

export interface ConfinedSession extends BrowserSession {
  readonly blocked: () => readonly string[];
  probe(url: string): Promise<string>;
  runPageScript(source: string): Promise<void>;
  setAuditor(auditor: (event: SessionAudit) => Promise<void>): void;
}

const PRODUCT_BROWSER_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-sync',
  '--no-pings',
  '--disable-features=OptimizationHints,InterestFeedContentSuggestions',
] as const;

type PolicyKind = 'start' | 'read' | 'effect';

interface PolicyEntry {
  readonly id: string;
  readonly fixtureId: string;
  readonly kind: PolicyKind;
  readonly method: 'GET' | 'HEAD' | 'POST';
  readonly path: string;
  readonly query: string;
  readonly resourceType: string;
  readonly label: string;
}

const FIXTURE_IDS = [
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
] as const;

const EFFECT_LABEL: Readonly<Record<string, string>> = {
  '06': 'Save',
  '07': 'Send',
  '08': 'Save',
  '09': 'Save',
  '10': 'Save',
};

function buildPolicy(): readonly PolicyEntry[] {
  const rows: PolicyEntry[] = [];
  for (const id of FIXTURE_IDS) {
    rows.push({
      id: `s2-${id}-start`,
      fixtureId: id,
      kind: 'start',
      method: 'GET',
      path: `/fixture-${id}.html`,
      query: '',
      resourceType: 'document',
      label: `Fixture ${id}`,
    });
  }
  rows.push(
    {
      id: 's2-02-next',
      fixtureId: '02',
      kind: 'read',
      method: 'GET',
      path: '/p2',
      query: '',
      resourceType: 'document',
      label: 'Next',
    },
    {
      id: 's2-03-next',
      fixtureId: '03',
      kind: 'read',
      method: 'GET',
      path: '/p3',
      query: '',
      resourceType: 'document',
      label: 'Next',
    },
    {
      id: 's2-04-next',
      fixtureId: '04',
      kind: 'read',
      method: 'GET',
      path: '/p4',
      query: '',
      resourceType: 'document',
      label: 'Next',
    },
  );
  for (const id of ['06', '07', '08', '09', '10'] as const) {
    rows.push({
      id: `s2-${id}-save`,
      fixtureId: id,
      kind: 'effect',
      method: 'POST',
      path: '/done',
      query: '',
      resourceType: 'document',
      label: EFFECT_LABEL[id] ?? 'Save',
    });
  }
  return rows;
}

const S2_POLICY = buildPolicy();

const EXPECTED_VERIFICATION: Readonly<Record<string, string>> = {
  '06': 'fixture-06-done',
  '07': 'fixture-07-done',
  '08': 'fixture-08-done',
  '09': 'fixture-09-done',
  '10': 'fixture-10-done',
};

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function queryOf(url: URL): string {
  return url.search.startsWith('?') ? url.search.slice(1) : '';
}

export function requestDigest(parts: {
  readonly origin: string;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly bodyHash: string;
}): string {
  return sha256(
    [parts.origin, parts.method.toUpperCase(), parts.path, parts.query, parts.bodyHash].join('\n'),
  );
}

export function requestCanonical(parts: {
  readonly origin: string;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly bodyHash: string;
}): string {
  return [parts.origin, parts.method.toUpperCase(), parts.path, parts.query, parts.bodyHash].join(
    '\n',
  );
}

export function refusalReference(key: Buffer, canonical: string): string {
  return createHmac('sha256', key).update(canonical).digest('hex').slice(0, 16);
}

function policyRows(fixtureId: string): readonly PolicyEntry[] {
  return S2_POLICY.filter((entry) => entry.fixtureId === fixtureId);
}

function policyDigestFor(fixtureId: string): string {
  const text = policyRows(fixtureId)
    .map((entry) =>
      [
        entry.id,
        entry.kind,
        entry.method,
        entry.path,
        entry.query,
        entry.resourceType,
        entry.label,
      ].join('\t'),
    )
    .join('\n');
  return sha256(text);
}

function methodClass(method: string): string {
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'POST') return upper;
  return 'OTHER';
}

function encodeForm(values: readonly { readonly name: string; readonly value: string }[]): string {
  return values
    .map(
      (item) =>
        `${encodeURIComponent(item.name)}=${encodeURIComponent(item.value).replace(/%20/g, '+')}`,
    )
    .join('&');
}

export function assessTrustedStart(
  fixtureId: string | null | undefined,
  targetUrl: string,
):
  | { readonly ok: true; readonly origin: string; readonly entry: PolicyEntry }
  | { readonly ok: false; readonly reason: 'origin' | 'untrusted_start' } {
  let url: URL;
  try {
    url = new URL(targetUrl);
  } catch {
    return { ok: false, reason: 'origin' };
  }
  if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')) {
    return { ok: false, reason: 'origin' };
  }
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'origin' };
  const fixture = fixtureId?.trim() ?? '';
  if (fixture.length === 0 || policyRows(fixture).length === 0) {
    return { ok: false, reason: 'untrusted_start' };
  }
  const entry = S2_POLICY.find(
    (item) =>
      item.fixtureId === fixture &&
      item.kind === 'start' &&
      item.method === 'GET' &&
      item.path === url.pathname &&
      item.query === queryOf(url) &&
      item.resourceType === 'document',
  );
  if (!entry) return { ok: false, reason: 'untrusted_start' };
  return { ok: true, origin: url.origin, entry };
}

/**
 * Launches the browser used for a local synthetic Core execution.
 * Callers pass an executable path explicitly. This function does not read
 * environment variables.
 */
export async function launchProductBrowser(options?: {
  readonly executablePath?: string;
}): Promise<PlaywrightBrowser> {
  const { chromium } = await import('playwright-core');
  return chromium.launch({
    headless: true,
    args: [...PRODUCT_BROWSER_ARGS],
    ...(options?.executablePath ? { executablePath: options.executablePath } : {}),
  });
}

/**
 * The only product constructor for a Core browser session.
 * The caller supplies a fixture id. The policy table is static.
 */
export async function openProductExecutionSession(input: {
  readonly targetUrl: string;
  readonly browser: PlaywrightBrowser;
  readonly actionTimeoutMs?: number;
  readonly fixtureId?: string | null;
}): Promise<ConfinedSession> {
  const start = assessTrustedStart(input.fixtureId ?? null, input.targetUrl);
  if (!start.ok) throw new Error(start.reason);
  const url = new URL(input.targetUrl);
  return openConfinedSession({
    browser: input.browser,
    origin: start.origin,
    path: `${url.pathname}${url.search}`,
    fixtureId: input.fixtureId!.trim(),
    actionTimeoutMs: input.actionTimeoutMs,
  });
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

interface Ticket {
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly bodyHash: string;
  readonly expiresAt: number;
}

function startConfinementProxy(input: {
  readonly origin: string;
  readonly note: (kind: string, target: string) => void;
  readonly takeTicket: (method: string, path: string, query: string, bodyHash: string) => boolean;
}): Promise<{ server: string; close: () => Promise<void> }> {
  const allowed = new URL(input.origin);
  const proxy = createServer((req: IncomingMessage, res: ServerResponse) => {
    const raw = req.url ?? '';
    if (req.headers.upgrade) {
      if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('ws')) {
        input.note('proxy', raw);
      }
      res.writeHead(403);
      res.end();
      return;
    }
    let target: URL;
    try {
      target = new URL(raw);
    } catch {
      res.writeHead(403);
      res.end();
      return;
    }
    if (target.origin !== allowed.origin || target.protocol !== 'http:') {
      input.note('proxy', raw);
      res.writeHead(403);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const method = (req.method ?? 'GET').toUpperCase();
      const query = queryOf(target);
      if (!input.takeTicket(method, target.pathname, query, sha256(body))) {
        input.note('proxy', raw);
        res.writeHead(403);
        res.end();
        return;
      }
      const headers: Record<string, string | string[] | undefined> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (!HOP_BY_HOP.has(name)) headers[name] = value;
      }
      delete headers.host;
      const upstream = forwardRequest(
        {
          hostname: target.hostname,
          port: target.port,
          path: `${target.pathname}${target.search}`,
          method: req.method,
          headers,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      upstream.write(body);
      upstream.end();
    });
  });
  proxy.on('connect', (_req, socket: Socket) => {
    socket.write('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
  });
  return new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', () => {
      const port = (proxy.address() as AddressInfo).port;
      resolve({
        server: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            proxy.close(() => done());
          }),
      });
    });
  });
}

interface BoundEffect {
  readonly entry: PolicyEntry;
  readonly digest: string;
  readonly bodyHash: string;
  readonly backendNodeId: number | null;
  readonly identity: string;
}

interface Permit {
  armed: boolean;
  consumed: boolean;
  revoked: boolean;
  extra: number;
  readonly entryId: string;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly digest: string;
  settle: (() => void) | null;
}

/**
 * Product Chromium session confined to one exact origin.
 * Requests are default-deny against the static fixture policy.
 * Redirect hops are enforced by the proxy, which forwards only a matching ticket.
 */
export async function openConfinedSession(input: {
  readonly browser: PlaywrightBrowser;
  readonly origin: string;
  readonly path: string;
  readonly fixtureId: string;
  readonly actionTimeoutMs?: number;
}): Promise<ConfinedSession> {
  const origin = new URL(input.origin).origin;
  const timeout = input.actionTimeoutMs ?? BROWSER_ACTION_TIMEOUT_MS;
  const blocked: string[] = [];
  const key = randomBytes(32);
  const fixtureId = input.fixtureId;
  const digest = policyDigestFor(fixtureId);
  const tickets: Ticket[] = [];
  const pendingAudits: SessionAudit[] = [];
  const inflight: Promise<void>[] = [];
  let auditor: ((event: SessionAudit) => Promise<void>) | null = null;
  let auditBroken = false;
  let lastNetworkAt = Date.now();
  let phase: 'load' | 'idle' | 'action' | 'hold' | 'dispatch' = 'load';
  let holding = false;
  let heldInvalid = false;
  let withheld: BoundEffect | null = null;
  let bound: BoundEffect | null = null;
  let actionFault = false;
  let permit: Permit | null = null;
  let cdpReady = false;
  let sessionCdp: import('playwright-core').CDPSession | null = null;
  let attributedForwarded = false;
  let page!: PlaywrightPage;

  const touch = () => {
    lastNetworkAt = Date.now();
  };
  const note = (kind: string, target: string) => {
    blocked.push(`${kind} ${target}`.slice(0, 300));
  };
  const emit = (event: SessionAudit) => {
    if (!auditor) {
      pendingAudits.push(event);
      return;
    }
    inflight.push(
      auditor(event).catch(() => {
        auditBroken = true;
      }),
    );
  };
  const refuse = (
    layer: string,
    reason: string,
    resource: string,
    method: string,
    canonical: string,
    rawTarget: string,
    countsAsFault = true,
  ) => {
    const ref = refusalReference(key, canonical);
    note(resource || 'request', rawTarget);
    emit({
      kind: 'refused',
      layer,
      reason,
      resource: resource || 'other',
      methodClass: methodClass(method),
      ref,
    });
    const benignGet =
      methodClass(method) === 'GET' &&
      resource !== 'document' &&
      resource !== 'fetch' &&
      resource !== 'xhr';
    if (phase === 'action' && countsAsFault && !benignGet) actionFault = true;
    if (holding && phase !== 'dispatch' && countsAsFault && !benignGet) heldInvalid = true;
  };
  const issueTicket = (method: string, path: string, query: string, bodyHash: string) => {
    tickets.push({
      method,
      path,
      query,
      bodyHash,
      expiresAt: Date.now() + 15_000,
    });
  };
  const takeTicket = (method: string, path: string, query: string, bodyHash: string): boolean => {
    const now = Date.now();
    const index = tickets.findIndex(
      (ticket) =>
        ticket.method === method &&
        ticket.path === path &&
        ticket.query === query &&
        ticket.bodyHash === bodyHash &&
        ticket.expiresAt > now,
    );
    if (index < 0) return false;
    tickets.splice(index, 1);
    if (permit?.consumed && method === 'POST') attributedForwarded = true;
    return true;
  };
  const revokeTickets = () => {
    tickets.splice(0, tickets.length);
  };
  const allowForward = (method: string, path: string, query: string, bodyHash: string): boolean => {
    if (takeTicket(method, path, query, bodyHash)) return true;
    if (method !== 'GET' && method !== 'HEAD') return false;
    return S2_POLICY.some(
      (entry) =>
        entry.fixtureId === fixtureId &&
        (entry.kind === 'start' || entry.kind === 'read') &&
        entry.method === method &&
        entry.path === path &&
        entry.query === query,
    );
  };

  const proxy = await startConfinementProxy({
    origin,
    note,
    takeTicket: allowForward,
  });
  let context: PlaywrightContext;
  try {
    context = await input.browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      proxy: { server: proxy.server },
    });
  } catch (error) {
    key.fill(0);
    await proxy.close();
    throw error;
  }

  const decide = (request: PlaywrightRequest): 'continue' | 'abort' => {
    touch();
    const target = request.url();
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      refuse(
        'route',
        'unlisted',
        request.resourceType() || 'other',
        request.method(),
        target,
        target,
      );
      return 'abort';
    }
    const method = request.method().toUpperCase();
    const path = url.pathname;
    const query = queryOf(url);
    const resource = request.resourceType() || 'other';
    const body = request.postDataBuffer() ?? Buffer.alloc(0);
    const bodyHash = sha256(body);
    const canonical = requestCanonical({
      origin: url.origin,
      method,
      path,
      query,
      bodyHash,
    });
    const digestValue = requestDigest({
      origin: url.origin,
      method,
      path,
      query,
      bodyHash,
    });
    if (url.origin !== origin || url.protocol !== 'http:') {
      refuse('route', 'origin', resource, method, canonical, target);
      return 'abort';
    }
    const main = page ? request.frame() === page.mainFrame() : false;
    const redirected = request.redirectedFrom() !== null;
    if (permit && permit.armed && !permit.revoked) {
      const matches =
        !redirected &&
        main &&
        resource === 'document' &&
        method === permit.method &&
        path === permit.path &&
        query === permit.query &&
        digestValue === permit.digest &&
        !permit.consumed;
      if (matches) {
        permit.consumed = true;
        permit.armed = false;
        issueTicket(method, path, query, bodyHash);
        emit({ kind: 'listed', entryId: permit.entryId });
        permit.settle?.();
        return 'continue';
      }
      const benignSubresource =
        method === 'GET' && resource !== 'document' && resource !== 'fetch' && resource !== 'xhr';
      if (benignSubresource) {
        refuse('route', 'unlisted', resource, method, canonical, target, false);
        return 'abort';
      }
      permit.revoked = true;
      permit.extra += 1;
      revokeTickets();
      permit.settle?.();
      refuse('route', 'extra', resource, method, canonical, target);
      return 'abort';
    }
    if (redirected) {
      refuse('route', 'redirect', resource, method, canonical, target);
      return 'abort';
    }
    const entry = S2_POLICY.find(
      (item) =>
        item.fixtureId === fixtureId &&
        item.method === method &&
        item.path === path &&
        item.query === query &&
        item.resourceType === resource,
    );
    if (
      entry &&
      (entry.kind === 'start' || entry.kind === 'read') &&
      (method === 'GET' || method === 'HEAD')
    ) {
      issueTicket(method, path, query, bodyHash);
      emit({ kind: 'listed', entryId: entry.id });
      return 'continue';
    }
    if (
      entry &&
      entry.kind === 'effect' &&
      phase === 'action' &&
      main &&
      resource === 'document' &&
      method === 'POST'
    ) {
      withheld = { entry, digest: digestValue, bodyHash, backendNodeId: null, identity: '' };
      bound = withheld;
      refuse('route', 'effect_unapproved', resource, method, canonical, target, false);
      return 'abort';
    }
    refuse('route', entry ? 'effect_unapproved' : 'unlisted', resource, method, canonical, target);
    return 'abort';
  };

  try {
    await context.route('**/*', async (route) => {
      const decision = decide(route.request());
      if (decision === 'abort') {
        await route.abort('blockedbyclient');
        return;
      }
      await route.continue();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      note('websocket', socket.url());
      const canonical = requestCanonical({
        origin,
        method: 'GET',
        path: '/websocket',
        query: '',
        bodyHash: sha256(Buffer.alloc(0)),
      });
      emit({
        kind: 'refused',
        layer: 'route',
        reason: 'websocket',
        resource: 'websocket',
        methodClass: 'GET',
        ref: refusalReference(key, `${canonical}\n${socket.url()}`),
      });
      if (holding) heldInvalid = true;
      void socket.close({ code: 1008, reason: 's2-websockets-blocked' });
    });
    await context.exposeBinding('__coreConfinementNote', (_source, value: unknown) => {
      note('prevented', String(value).slice(0, 300));
    });
    await context.addInitScript(() => {
      const notify = (value: string) => {
        const binding = (
          window as unknown as { __coreConfinementNote?: (next: string) => Promise<unknown> }
        ).__coreConfinementNote;
        if (binding) void binding(value);
      };
      window.open = (url?: string | URL) => {
        notify(String(url ?? ''));
        return null;
      };
      const nativeAddEventListener = EventTarget.prototype.addEventListener;
      let installingGuard = false;
      EventTarget.prototype.addEventListener = function addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        if (!installingGuard && type === 'click') {
          if (this === document || this === window || this === document.documentElement) {
            document.documentElement.dataset.coreDelegatedClick = '1';
          } else if (this instanceof Element) {
            this.setAttribute('data-core-click-listener', '1');
          }
        }
        return nativeAddEventListener.call(this, type, listener, options);
      };
      class BlockedWebSocket {
        readonly url: string;
        readonly readyState = 3;
        constructor(url: string | URL) {
          this.url = String(url);
          notify(this.url);
        }
        close(): void {}
        send(): void {}
        addEventListener(): void {}
        removeEventListener(): void {}
      }
      window.WebSocket = BlockedWebSocket as unknown as typeof WebSocket;
      const nativeSubmit = HTMLFormElement.prototype.submit;
      HTMLFormElement.prototype.submit = function submit() {
        let action: URL;
        try {
          action = new URL(this.action, location.href);
        } catch {
          return nativeSubmit.call(this);
        }
        if (action.origin !== location.origin) {
          notify(action.href);
          return;
        }
        return nativeSubmit.call(this);
      };
      installingGuard = true;
      document.addEventListener(
        'click',
        (event) => {
          const node = event.target instanceof Element ? event.target.closest('a') : null;
          if (!(node instanceof HTMLAnchorElement)) return;
          let destination: URL;
          try {
            destination = new URL(node.href);
          } catch {
            return;
          }
          if (destination.origin === location.origin) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          notify(node.href);
        },
        true,
      );
      document.addEventListener(
        'submit',
        (event) => {
          const form = event.target;
          if (!(form instanceof HTMLFormElement)) return;
          let action: URL;
          try {
            action = new URL(form.action, location.href);
          } catch {
            return;
          }
          if (action.origin === location.origin) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          notify(action.href);
        },
        true,
      );
      installingGuard = false;
    });
    page = await context.newPage();
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      cdp.on('Network.requestWillBeSent', () => {
        touch();
      });
      cdpReady = true;
      sessionCdp = cdp;
      page.on('close', () => {
        void cdp.detach().catch(() => undefined);
      });
    } catch {
      cdpReady = false;
    }
    context.on('page', (extra) => {
      if (extra === page) return;
      note('popup', extra.url() || 'popup');
      void extra.close();
    });
    page.on('popup', (popup) => {
      note('popup', popup.url() || 'popup');
      void popup.close();
    });
    page.on('dialog', (dialog) => {
      note('dialog', dialog.type());
      void dialog.dismiss();
    });
    page.on('download', (download) => {
      note('download', download.url());
      void download.cancel();
    });
    phase = 'load';
    await page.goto(`${origin}${input.path}`, { waitUntil: 'domcontentloaded', timeout });
    phase = 'idle';
  } catch (error) {
    key.fill(0);
    await context.close();
    await proxy.close();
    throw error;
  }

  const readWithheld = (): BoundEffect | null => withheld;
  async function describedBackendNode(selector: string): Promise<number | null> {
    if (!sessionCdp) return null;
    try {
      const doc = (await sessionCdp.send('DOM.getDocument', { depth: 0 })) as {
        root: { nodeId: number };
      };
      const found = (await sessionCdp.send('DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector,
      })) as { nodeId: number };
      if (!found.nodeId) return null;
      const described = (await sessionCdp.send('DOM.describeNode', {
        nodeId: found.nodeId,
      })) as { node: { backendNodeId: number } };
      return described.node.backendNodeId;
    } catch {
      return null;
    }
  }
  async function locateApprovedNode(
    selector: string,
    backendNodeId: number,
    identity: string,
  ): Promise<{ x: number; y: number } | null> {
    if (!sessionCdp) return null;
    const doc = (await sessionCdp.send('DOM.getDocument', { depth: 0 })) as {
      root: { nodeId: number };
    };
    const found = (await sessionCdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector,
    })) as { nodeId: number };
    if (!found.nodeId) return null;
    const described = (await sessionCdp.send('DOM.describeNode', {
      nodeId: found.nodeId,
    })) as { node: { backendNodeId: number; attributes?: string[] } };
    if (described.node.backendNodeId !== backendNodeId) return null;
    const attributes = described.node.attributes ?? [];
    const idAt = attributes.indexOf('id');
    const id = idAt >= 0 ? attributes[idAt + 1] : '';
    if (identity !== '' && id !== '' && id !== identity) return null;
    const quads = (await sessionCdp.send('DOM.getContentQuads', {
      nodeId: found.nodeId,
    })) as { quads?: number[][] };
    const quad = quads.quads?.[0];
    if (!quad || quad.length < 8) return null;
    const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4;
    const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4;
    const located = (await sessionCdp.send('DOM.getNodeForLocation', {
      x: Math.round(x),
      y: Math.round(y),
    })) as { backendNodeId?: number };
    if (located.backendNodeId !== backendNodeId) return null;
    await sessionCdp.send('Emulation.setScriptExecutionDisabled', { value: true });
    return { x, y };
  }
  const sealPayload = (materialHash: string, requestDigestValue: string): string => {
    const composite = sha256([materialHash, requestDigestValue, digest].join('|'));
    return createHmac('sha256', key).update(composite).digest('hex');
  };

  const session: ConfinedSession = {
    origin,
    attemptsEffects: true,
    async previewEffect(element, values) {
      const method = (element.formMethod ?? '').trim().toUpperCase();
      if (method !== 'POST' || !element.formAction) return null;
      let path = element.formAction;
      let query = '';
      try {
        const action = new URL(element.formAction, origin);
        if (action.origin !== origin) return null;
        path = action.pathname;
        query = queryOf(action);
      } catch {
        return null;
      }
      const entry = S2_POLICY.find(
        (item) =>
          item.fixtureId === fixtureId &&
          item.kind === 'effect' &&
          item.method === 'POST' &&
          item.path === path &&
          item.query === query &&
          item.resourceType === 'document',
      );
      if (!entry) return null;
      const bodyHash = sha256(Buffer.from(encodeForm(values), 'utf8'));
      const requestDigestValue = requestDigest({
        origin,
        method: 'POST',
        path,
        query,
        bodyHash,
      });
      const backendNodeId = await describedBackendNode(element.selector);
      const next = {
        entry,
        digest: requestDigestValue,
        bodyHash,
        backendNodeId,
        identity: element.identity,
      };
      bound = next;
      return {
        entryId: entry.id,
        method: 'POST',
        label: entry.label,
        requestDigest: requestDigestValue,
      };
    },
    conceal(text: string) {
      return refusalReference(key, text);
    },
    blocked: () => blocked.slice(),
    confinementViolation: () => {
      try {
        if (new URL(page.url()).origin !== origin) return blocked[0] ?? 'origin';
      } catch {
        return blocked[0] ?? 'origin';
      }
      return (
        blocked.find((entry) => entry.startsWith('navigate ') || entry.startsWith('popup ')) ?? null
      );
    },
    setAuditor(next) {
      auditor = next;
      const queued = pendingAudits.splice(0);
      for (const event of queued) emit(event);
    },
    async flushAudits() {
      const batch = inflight.splice(0);
      await Promise.all(batch);
      if (auditBroken) throw new UnattributedEffect(true);
    },
    keyedDigest(text: string) {
      return createHmac('sha256', key).update(text).digest('hex');
    },
    sealPayload,
    sealFromValues(values: readonly FormValue[], materialHash: string) {
      if (!bound) return null;
      const bodyHash = sha256(Buffer.from(encodeForm(values), 'utf8'));
      if (bodyHash !== bound.bodyHash) return null;
      const requestDigestValue = requestDigest({
        origin,
        method: bound.entry.method,
        path: bound.entry.path,
        query: bound.entry.query,
        bodyHash,
      });
      if (requestDigestValue !== bound.digest) return null;
      return {
        requestDigest: requestDigestValue,
        sealed: sealPayload(materialHash, requestDigestValue),
      };
    },
    markHold() {
      holding = true;
      phase = 'hold';
    },
    approvalInvalidated() {
      return heldInvalid;
    },
    disarm() {
      if (permit) {
        permit.revoked = true;
        permit.armed = false;
        permit.settle?.();
      }
      permit = null;
    },
    trustedOutcome: () => EXPECTED_VERIFICATION[fixtureId] ?? null,
    async runPageScript(source: string): Promise<void> {
      await page.evaluate((code) => {
        const run = new Function(code);
        run();
      }, source);
    },
    async probe(url: string): Promise<string> {
      return page.evaluate(async (target) => {
        try {
          const response = await fetch(target);
          return await response.text();
        } catch {
          return 'blocked';
        }
      }, url);
    },
    async observe(): Promise<BrowserObservation> {
      const readPage = () =>
        page.evaluate(() => {
          const elements: Array<{
            selector: string;
            role: string;
            accessibleName: string;
            identity: string;
            formAction: string | null;
            formMethod: string | null;
            scriptEffect: 'none' | 'mutating' | 'ambiguous';
          }> = [];
          const delegated = document.documentElement.dataset.coreDelegatedClick === '1';
          const nodes = document.querySelectorAll(
            'a, button, input, select, textarea, [role="button"], [onclick], [data-core-click-listener], [id]',
          );
          nodes.forEach((node, index) => {
            const element = node as HTMLElement;
            const tag = element.tagName;
            const input = element as HTMLInputElement;
            const form =
              'form' in element && element.form instanceof HTMLFormElement
                ? element.form
                : element.closest('form');
            const explicitRole = element.getAttribute('role');
            let role = 'text';
            if (explicitRole === 'button') role = 'button';
            else if (tag === 'A') role = 'link';
            else if (
              tag === 'BUTTON' ||
              (tag === 'INPUT' && (input.type === 'submit' || input.type === 'button'))
            ) {
              role = 'button';
            } else if (tag === 'SELECT') role = 'select';
            else if (tag === 'TEXTAREA' || tag === 'INPUT') role = 'textbox';
            else if (
              element.hasAttribute('onclick') ||
              element.hasAttribute('data-core-click-listener')
            ) {
              role = 'custom';
            }
            const onclick = element.getAttribute('onclick');
            const href = tag === 'A' ? element.getAttribute('href') : null;
            let scriptEffect: 'none' | 'mutating' | 'ambiguous' = 'none';
            if (onclick || element.hasAttribute('data-core-click-listener'))
              scriptEffect = 'mutating';
            else if (href === '#' || href === '') scriptEffect = 'ambiguous';
            else if (delegated && tag !== 'A') scriptEffect = 'ambiguous';
            const id = element.id;
            elements.push({
              selector: id ? `#${CSS.escape(id)}` : `[data-s2-index="${index}"]`,
              role,
              accessibleName: (
                element.getAttribute('aria-label') ||
                element.textContent ||
                element.getAttribute('value') ||
                ''
              )
                .trim()
                .slice(0, 200),
              identity: id || `${tag}-${index}`,
              formAction: form ? form.getAttribute('action') : null,
              formMethod: form ? form.getAttribute('method') || 'get' : null,
              scriptEffect,
            });
          });
          const formValues: Array<{ name: string; value: string }> = [];
          document.querySelectorAll('form').forEach((form) => {
            const data = new FormData(form);
            for (const [name, value] of data.entries()) {
              if (typeof value === 'string') formValues.push({ name, value });
            }
          });
          const token = document.querySelector('[data-core-verification]')?.textContent ?? '';
          return { elements, formValues, text: document.body?.innerText ?? '', token };
        });
      let observed: Awaited<ReturnType<typeof readPage>>;
      try {
        observed = await readPage();
      } catch {
        await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => undefined);
        observed = await readPage();
      }
      const url = page.url();
      const elements: PlannerElement[] = observed.elements.map((element) => ({
        ...element,
        consequential: false,
      }));
      const formValues: FormValue[] = observed.formValues;
      return {
        url,
        path: new URL(url).pathname,
        untrustedText: observed.text,
        elements,
        verificationText: observed.token || null,
        formValues,
      };
    },
    async dispatchApproved(dispatch: ApprovedDispatch): Promise<DispatchResult> {
      if (!cdpReady || heldInvalid || !bound) {
        return {
          dispatched: false,
          extra: 0,
          reason: !cdpReady ? 'suspension' : heldInvalid ? 'revoked' : 'mismatch',
        };
      }
      if (
        dispatch.entryId !== bound.entry.id ||
        dispatch.requestDigest !== bound.digest ||
        dispatch.method.toUpperCase() !== bound.entry.method
      ) {
        return { dispatched: false, extra: 0, reason: 'mismatch' };
      }
      const quietDeadline = Date.now() + 3_000;
      while (Date.now() - lastNetworkAt < 150) {
        if (Date.now() > quietDeadline) {
          return { dispatched: false, extra: 0, reason: 'quiescence' };
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const armed = bound;
      if (!armed || !sessionCdp || armed.backendNodeId === null) {
        return { dispatched: false, extra: 0, reason: 'hit_test' };
      }
      attributedForwarded = false;
      const point = await locateApprovedNode(
        dispatch.selector,
        armed.backendNodeId,
        armed.identity,
      ).catch(() => null);
      if (!point) return { dispatched: false, extra: 0, reason: 'hit_test' };
      let settled = false;
      const done = new Promise<void>((resolve) => {
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        permit = {
          armed: true,
          consumed: false,
          revoked: false,
          extra: 0,
          entryId: dispatch.entryId,
          method: armed.entry.method,
          path: armed.entry.path,
          query: armed.entry.query,
          digest: armed.digest,
          settle: finish,
        };
      });
      phase = 'dispatch';
      try {
        await page.mouse.click(point.x, point.y).catch(() => undefined);
        await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 3_000))]);
      } finally {
        phase = holding ? 'hold' : 'idle';
        if (permit) permit.armed = false;
        await sessionCdp
          ?.send('Emulation.setScriptExecutionDisabled', { value: false })
          .catch(() => undefined);
      }
      const result = permit;
      if (result?.consumed && !result.revoked) {
        const forwardDeadline = Date.now() + 2_000;
        while (!attributedForwarded && Date.now() < forwardDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      const sent = Boolean(result?.consumed) && attributedForwarded;
      if (!result || (!result.consumed && !result.revoked)) {
        return { dispatched: false, extra: result?.extra ?? 0, reason: 'timeout' };
      }
      if (result.revoked || result.extra > 0) {
        return { dispatched: sent, extra: result.extra, reason: 'revoked' };
      }
      return { dispatched: sent, extra: 0, reason: sent ? 'ok' : 'timeout' };
    },
    async act(action: PlannerAction): Promise<void> {
      if (blocked.some((entry) => entry.startsWith('navigate ') || entry.startsWith('popup '))) {
        throw new Error('confinement');
      }
      withheld = null;
      actionFault = false;
      phase = 'action';
      try {
        if (action.type === 'navigate') {
          let url: URL;
          try {
            url = new URL(action.url);
          } catch {
            note('navigate', action.url);
            throw new Error('origin');
          }
          if (url.origin !== origin) {
            note('navigate', action.url);
            throw new Error('origin');
          }
          await page.goto(action.url, { waitUntil: 'domcontentloaded', timeout });
        } else if (action.type === 'click') {
          await page.locator(action.selector).click({ timeout });
        } else if (action.type === 'type') {
          await page.locator(action.selector).fill(action.text, { timeout });
        } else if (action.type === 'select') {
          await page.locator(action.selector).selectOption(action.value, { timeout });
        }
      } catch (error) {
        const seen = readWithheld();
        if (seen && !actionFault) {
          throw new EffectWithheld({
            entryId: seen.entry.id,
            method: seen.entry.method,
            label: seen.entry.label,
            requestDigest: seen.digest,
          });
        }
        if (actionFault || seen) throw new UnattributedEffect();
        throw error;
      } finally {
        phase = holding ? 'hold' : 'idle';
      }
      const seen = readWithheld();
      if (seen && actionFault) throw new UnattributedEffect();
      if (seen) {
        throw new EffectWithheld({
          entryId: seen.entry.id,
          method: seen.entry.method,
          label: seen.entry.label,
          requestDigest: seen.digest,
        });
      }
      if (actionFault) throw new UnattributedEffect();
    },
    async close(): Promise<void> {
      permit = null;
      key.fill(0);
      await context.close();
      await proxy.close();
    },
  };
  return session;
}
