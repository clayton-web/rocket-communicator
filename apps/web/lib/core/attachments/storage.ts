/**
 * Private object storage for Core attachment bytes.
 *
 * Only an in-memory adapter exists in this slice (local development and tests). The
 * production adapter (a private Supabase Storage bucket, server-side only) is a later,
 * separately approved slice; see ATTACHMENTS_DESIGN.md. Until one is configured, every
 * attachment route answers DEPENDENCY_UNAVAILABLE and nothing is stored anywhere.
 */
export interface AttachmentStorage {
  /** Store bytes once under key. Must not overwrite an existing key. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Read stored bytes, or null when the key is absent. */
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** Remove keys; absent keys are ignored. */
  remove(keys: readonly string[]): Promise<void>;
}

export class MemoryAttachmentStorage implements AttachmentStorage {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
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
}

let injected: AttachmentStorage | null = null;

/** Tests and local development inject an adapter. */
export function setAttachmentStorageForTests(storage: AttachmentStorage | null): void {
  injected = storage;
}

/** Local development only: an in-process store when ATTACHMENTS_LOCAL_MEMORY=true outside production. */
let localMemory: MemoryAttachmentStorage | null = null;

export function getAttachmentStorage(): AttachmentStorage | null {
  if (injected) return injected;
  if (process.env.ATTACHMENTS_LOCAL_MEMORY === 'true' && process.env.NODE_ENV !== 'production') {
    localMemory ??= new MemoryAttachmentStorage();
    return localMemory;
  }
  return null;
}

/** Objects are keyed by opaque ids only; no file name or other owner text is in a key. */
export function storageKeyFor(organizationId: string, actorId: string, attachmentId: string) {
  return `core/${organizationId}/${actorId}/${attachmentId}`;
}
