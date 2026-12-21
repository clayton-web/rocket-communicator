import { createHash, timingSafeEqual } from 'node:crypto';
import { stripDeniedLinks } from '../g1/policy';

/** Callback events the F-1 routine used, plus 'error'. */
export const RELAY_EVENTS = [
  'started',
  'progress',
  'final',
  'approval_required',
  'cancelled',
  'error',
] as const;
export type RelayEventName = (typeof RELAY_EVENTS)[number];

export interface RelayArtifact {
  readonly name: string;
  readonly mime: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly contentBase64: string;
  /** Set when the bot uploaded the file to a reserved return slot instead of sending it inline. */
  readonly attachmentId?: string;
}

/** A slot-form artifact: {attachment_id, name?, mime?, sha256?, bytes?} with no content_base64. */
export interface RelaySlotArtifact {
  readonly attachmentId: string;
  readonly sha256: string | null;
}

export interface RelayCallbackEvent {
  readonly correlationId: string;
  readonly event: RelayEventName;
  readonly seq: number;
  readonly message: string;
  readonly answer: string | null;
  readonly draft: unknown;
  readonly artifacts: readonly RelayArtifact[];
  readonly slotArtifacts: readonly RelaySlotArtifact[];
  readonly limitations: readonly string[];
}

export const RELAY_CALLBACK_MAX_BYTES = 1_000_000;
export const RELAY_ARTIFACT_MAX_BYTES = 512_000;
export const RELAY_ARTIFACT_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/markdown',
  'text/csv',
  'text/plain',
];

export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export type ParseResult =
  | { readonly ok: true; readonly event: RelayCallbackEvent }
  | { readonly ok: false; readonly reason: string };

/** Validate one callback body. Artifacts are verified by sha256 and byte count. */
export function parseCallback(raw: string): ParseResult {
  if (Buffer.byteLength(raw, 'utf8') > RELAY_CALLBACK_MAX_BYTES)
    return { ok: false, reason: 'too_large' };
  let body: Record<string, unknown>;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'not_object' };
    body = v as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  const cid = body.correlation_id;
  if (typeof cid !== 'string' || !/^[A-Za-z0-9_-]{1,64}\.[0-9]{1,3}$/.test(cid))
    return { ok: false, reason: 'bad_correlation_id' };
  const event = body.event;
  if (typeof event !== 'string' || !(RELAY_EVENTS as readonly string[]).includes(event))
    return { ok: false, reason: 'bad_event' };
  const seq = body.seq;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1 || seq > 10_000)
    return { ok: false, reason: 'bad_seq' };
  const result = (body.result && typeof body.result === 'object' ? body.result : {}) as Record<
    string,
    unknown
  >;
  const artifacts: RelayArtifact[] = [];
  const slotArtifacts: RelaySlotArtifact[] = [];
  const rawArtifacts = Array.isArray(result.artifacts) ? result.artifacts : [];
  for (const a of rawArtifacts) {
    if (!a || typeof a !== 'object') return { ok: false, reason: 'bad_artifact' };
    const art = a as Record<string, unknown>;
    if (art.content_base64 === undefined && typeof art.attachment_id === 'string') {
      if (!/^att_[0-9a-f]{32}$/.test(art.attachment_id))
        return { ok: false, reason: 'bad_artifact' };
      if (
        art.sha256 !== undefined &&
        (typeof art.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(art.sha256))
      )
        return { ok: false, reason: 'bad_artifact' };
      slotArtifacts.push({
        attachmentId: art.attachment_id,
        sha256: typeof art.sha256 === 'string' ? art.sha256.toLowerCase() : null,
      });
      continue;
    }
    if (
      typeof art.name !== 'string' ||
      typeof art.mime !== 'string' ||
      typeof art.content_base64 !== 'string'
    ) {
      return { ok: false, reason: 'bad_artifact' };
    }
    if (!RELAY_ARTIFACT_MIME.includes(art.mime)) return { ok: false, reason: 'artifact_type' };
    const buf = Buffer.from(art.content_base64, 'base64');
    if (buf.byteLength > RELAY_ARTIFACT_MAX_BYTES)
      return { ok: false, reason: 'artifact_too_large' };
    const digest = createHash('sha256').update(buf).digest('hex');
    if (typeof art.sha256 === 'string' && art.sha256.toLowerCase() !== digest)
      return { ok: false, reason: 'artifact_digest_mismatch' };
    if (typeof art.bytes === 'number' && art.bytes !== buf.byteLength)
      return { ok: false, reason: 'artifact_size_mismatch' };
    artifacts.push({
      name: art.name.slice(0, 120),
      mime: art.mime,
      sha256: digest,
      bytes: buf.byteLength,
      contentBase64: buf.toString('base64'),
    });
  }
  const limitations = Array.isArray(result.limitations)
    ? result.limitations
        .filter((l): l is string => typeof l === 'string')
        .map((l) => l.slice(0, 300))
        .slice(0, 10)
    : [];
  return {
    ok: true,
    event: {
      correlationId: cid,
      event: event as RelayEventName,
      seq,
      message: typeof body.message === 'string' ? body.message.slice(0, 500) : '',
      answer: typeof result.answer === 'string' ? result.answer : null,
      draft: result.draft ?? null,
      artifacts,
      slotArtifacts,
      limitations,
    },
  };
}

export type RelayJobState =
  | 'queued'
  | 'submitted'
  | 'running'
  | 'completed'
  | 'needs_owner'
  | 'cancelled'
  | 'failed'
  | 'timed_out';

export interface RelayJob {
  readonly jobId: string;
  attempt: number;
  state: RelayJobState;
  submittedAtMs: number | null;
  startedAtMs: number | null;
  lastEventAtMs: number | null;
  progress: string | null;
  answer: string | null;
  draft: unknown;
  artifacts: RelayArtifact[];
  limitations: string[];
  removedLinks: string[];
  failure: string | null;
  seen: Set<string>;
  cancelRequested: boolean;
}

export const RELAY_START_TIMEOUT_MS = 180_000;
export const RELAY_PROGRESS_TIMEOUT_MS = 600_000;

export function newJob(jobId: string): RelayJob {
  return {
    jobId,
    attempt: 1,
    state: 'queued',
    submittedAtMs: null,
    startedAtMs: null,
    lastEventAtMs: null,
    progress: null,
    answer: null,
    draft: null,
    artifacts: [],
    limitations: [],
    removedLinks: [],
    failure: null,
    seen: new Set(),
    cancelRequested: false,
  };
}

export function isTerminal(state: RelayJobState): boolean {
  return ['completed', 'needs_owner', 'cancelled', 'failed', 'timed_out'].includes(state);
}

export type ApplyOutcome =
  'applied' | 'duplicate' | 'ignored_terminal' | 'wrong_attempt' | 'unknown_job';

/**
 * Apply a callback to a job. Accepts only correlation ids the job issued
 * (jobId.attempt). Duplicates are ignored. The first terminal event wins.
 */
export function applyCallback(
  job: RelayJob | undefined,
  ev: RelayCallbackEvent,
  nowMs: number,
): ApplyOutcome {
  if (!job) return 'unknown_job';
  const [jid, att] = ev.correlationId.split('.');
  if (jid !== job.jobId) return 'unknown_job';
  if (Number(att) !== job.attempt) return 'wrong_attempt';
  const key = ev.event + '|' + ev.seq;
  if (job.seen.has(key)) return 'duplicate';
  job.seen.add(key);
  if (isTerminal(job.state)) return 'ignored_terminal';
  job.lastEventAtMs = nowMs;
  switch (ev.event) {
    case 'started':
      job.state = 'running';
      job.startedAtMs = nowMs;
      return 'applied';
    case 'progress':
      if (job.state === 'submitted') job.state = 'running';
      job.progress = ev.message;
      return 'applied';
    case 'final': {
      const cleaned = stripDeniedLinks(ev.answer ?? ev.message);
      job.answer = cleaned.text;
      job.removedLinks = cleaned.removed;
      job.artifacts = [...ev.artifacts];
      job.limitations = [
        ...ev.limitations,
        ...cleaned.removed.map((s) => 'removed links to restricted source: ' + s),
      ];
      job.state = job.cancelRequested ? 'cancelled' : 'completed';
      return 'applied';
    }
    case 'approval_required':
      job.draft = ev.draft;
      job.state = 'needs_owner';
      return 'applied';
    case 'cancelled':
      job.state = 'cancelled';
      return 'applied';
    case 'error':
      job.state = 'failed';
      job.failure = ev.message || 'relay_error';
      return 'applied';
  }
}

/** Timeout sweep. Start must arrive within 3 minutes; a running job must report within 10 minutes. */
export function sweepTimeouts(job: RelayJob, nowMs: number): boolean {
  if (isTerminal(job.state)) return false;
  if (
    (job.state === 'submitted' || job.state === 'queued') &&
    job.submittedAtMs !== null &&
    nowMs - job.submittedAtMs > RELAY_START_TIMEOUT_MS
  ) {
    job.state = 'timed_out';
    job.failure = 'no_start_within_3_min';
    return true;
  }
  if (
    job.state === 'running' &&
    job.lastEventAtMs !== null &&
    nowMs - job.lastEventAtMs > RELAY_PROGRESS_TIMEOUT_MS
  ) {
    job.state = 'timed_out';
    job.failure = 'no_progress_within_10_min';
    return true;
  }
  return false;
}
