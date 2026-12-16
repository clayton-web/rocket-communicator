import { randomBytes } from 'node:crypto';

/**
 * Private object storage for Core attachment bytes.
 *
 * Adapters:
 * - MemoryAttachmentStorage: local development and tests.
 * - SupabaseAttachmentStorage: a private Supabase Storage bucket, server-side only. It is
 *   used only when ATTACHMENTS_STORAGE=supabase and the server-only variables are set.
 *   No bucket is created and no key is placed by this code; both need separate approval.
 * With no adapter configured, every attachment route answers DEPENDENCY_UNAVAILABLE and
 * nothing is stored anywhere.
 */
export interface SignedAttachmentUrl {
  url: string;
  expiresAt: Date;
}

export interface AttachmentStorage {
  /** Store bytes once under key. Must not overwrite an existing key. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Read stored bytes, or null when the key is absent. */
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** Remove keys; absent keys are ignored. */
  remove(keys: readonly string[]): Promise<void>;
  /** A short-lived link that reads the object without any credential. */
  signedDownloadUrl(key: string, ttlSeconds: number, now?: Date): Promise<SignedAttachmentUrl>;
  /** A one-time link that writes the object without any credential (relay returns). */
  signedUploadUrl(key: string, ttlSeconds: number): Promise<SignedAttachmentUpload>;
}

export interface SignedAttachmentUpload {
  url: string;
  /** Upload token the uploader sends with the PUT, when the store uses one. */
  token: string;
}

/** Signed links live five minutes: long enough for a preview or one worker fetch. */
export const SIGNED_URL_TTL_SECONDS = 300;

const KEY = /^core(?:-pending)?\/[A-Za-z0-9_.:~-]{1,64}\/[A-Za-z0-9_.:~-]{1,64}\/att_[0-9a-f]{32}$/;

export function assertStorageKey(key: string): void {
  if (!KEY.test(key)) throw new Error('storage key');
}

export class MemoryAttachmentStorage implements AttachmentStorage {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  /** Issued local links: token -> key and expiry. Resolved by the local dev route only. */
  readonly links = new Map<string, { key: string; expiresAt: Date }>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    assertStorageKey(key);
    if (this.objects.has(key)) throw new Error('object exists');
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType });
  }

  async get(key: string) {
    const found = this.objects.get(key);
    return found ? { bytes: new Uint8Array(found.bytes), contentType: found.contentType } : null;
  }

  async remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
  }

  async signedUploadUrl(key: string) {
    assertStorageKey(key);
    return { url: 'local-memory://upload/' + key, token: randomBytes(16).toString('hex') };
  }

  async signedDownloadUrl(key: string, ttlSeconds: number, now: Date = new Date()) {
    assertStorageKey(key);
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    this.links.set(token, { key, expiresAt });
    return { url: `local-memory://attachment/${token}`, expiresAt };
  }
}

export interface SupabaseStorageConfig {
  /** Project URL, e.g. https://<ref>.supabase.co */
  url: string;
  /** Server-only key with Storage access. Never sent to a client. */
  serviceKey: string;
  bucket: string;
  fetch?: typeof fetch;
}

export class AttachmentStorageError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number | null,
  ) {
    super(`Attachment storage ${operation} failed${status === null ? '' : ` (${status})`}.`);
    this.name = 'AttachmentStorageError';
  }
}

/**
 * Supabase Storage over its REST API, with fetch, so no client library state is involved.
 * The bucket must be private; signed links are the only way a client reads an object.
 */
export class SupabaseAttachmentStorage implements AttachmentStorage {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: SupabaseStorageConfig) {
    this.base = config.url.replace(/\/+$/, '');
    this.fetchImpl = config.fetch ?? fetch;
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(config.bucket)) throw new Error('bucket name');
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      authorization: `Bearer ${this.config.serviceKey}`,
      apikey: this.config.serviceKey,
      ...extra,
    };
  }

  private objectPath(key: string): string {
    assertStorageKey(key);
    return `${encodeURIComponent(this.config.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const response = await this.fetchImpl(
      `${this.base}/storage/v1/object/${this.objectPath(key)}`,
      {
        method: 'POST',
        headers: this.headers({ 'content-type': contentType, 'x-upsert': 'false' }),
        body: bytes as unknown as BodyInit,
      },
    );
    if (!response.ok) throw new AttachmentStorageError('put', response.status);
  }

  async get(key: string) {
    const response = await this.fetchImpl(
      `${this.base}/storage/v1/object/${this.objectPath(key)}`,
      {
        method: 'GET',
        headers: this.headers(),
      },
    );
    if (response.status === 404 || response.status === 400) return null;
    if (!response.ok) throw new AttachmentStorageError('get', response.status);
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    for (const key of keys) assertStorageKey(key);
    const response = await this.fetchImpl(
      `${this.base}/storage/v1/object/${encodeURIComponent(this.config.bucket)}`,
      {
        method: 'DELETE',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ prefixes: [...keys] }),
      },
    );
    if (!response.ok && response.status !== 404) {
      throw new AttachmentStorageError('remove', response.status);
    }
  }

  async signedUploadUrl(key: string) {
    const response = await this.fetchImpl(
      this.base + '/storage/v1/object/upload/sign/' + this.objectPath(key),
      {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({}),
      },
    );
    if (!response.ok) throw new AttachmentStorageError('sign-upload', response.status);
    const body = (await response.json()) as { url?: string; token?: string };
    if (!body.url || !body.url.startsWith('/object/upload/sign/')) {
      throw new AttachmentStorageError('sign-upload', null);
    }
    const token = body.token ?? new URL(this.base + body.url).searchParams.get('token') ?? '';
    return { url: this.base + '/storage/v1' + body.url, token };
  }

  async signedDownloadUrl(key: string, ttlSeconds: number, now: Date = new Date()) {
    const response = await this.fetchImpl(
      `${this.base}/storage/v1/object/sign/${this.objectPath(key)}`,
      {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ expiresIn: ttlSeconds }),
      },
    );
    if (!response.ok) throw new AttachmentStorageError('sign', response.status);
    const body = (await response.json()) as { signedURL?: string; signedUrl?: string };
    const signed = body.signedURL ?? body.signedUrl;
    if (!signed || !signed.startsWith('/object/sign/')) {
      throw new AttachmentStorageError('sign', null);
    }
    return {
      url: `${this.base}/storage/v1${signed}`,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    };
  }
}

let injected: AttachmentStorage | null = null;

/** Tests and local development inject an adapter. */
export function setAttachmentStorageForTests(storage: AttachmentStorage | null): void {
  injected = storage;
}

/** Local development only: an in-process store when ATTACHMENTS_LOCAL_MEMORY=true outside production. */
let localMemory: MemoryAttachmentStorage | null = null;
let supabase: SupabaseAttachmentStorage | null = null;

export function getAttachmentStorage(): AttachmentStorage | null {
  if (injected) return injected;
  if (process.env.ATTACHMENTS_LOCAL_MEMORY === 'true' && process.env.NODE_ENV !== 'production') {
    localMemory ??= new MemoryAttachmentStorage();
    return localMemory;
  }
  if (process.env.ATTACHMENTS_STORAGE === 'supabase') {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.ATTACHMENTS_STORAGE_SERVICE_KEY;
    const bucket = process.env.ATTACHMENTS_STORAGE_BUCKET;
    if (!url || !serviceKey || !bucket) return null;
    supabase ??= new SupabaseAttachmentStorage({ url, serviceKey, bucket });
    return supabase;
  }
  return null;
}

/** Objects are keyed by opaque ids only; no file name or other owner text is in a key. */
export function storageKeyFor(organizationId: string, actorId: string, attachmentId: string) {
  return `core/${organizationId}/${actorId}/${attachmentId}`;
}
