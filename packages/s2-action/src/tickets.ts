import { AUTHORIZER_UID, EXECUTOR_UID, GATE_UID } from './ids.js';

export interface Ticket {
  id: string;
  digest: string;
  expiresAt: number;
  nonce: string | null;
  cancelled: boolean;
  cancelReason: string | null;
  consumed: boolean;
}

export interface ControlRecord {
  kind: 'issue' | 'arm' | 'cancel' | 'consumed';
  uid: number;
  id: string;
  digest?: string;
  expiresAt?: number;
  nonce?: string;
  reason?: string;
}

export interface WireRequest {
  digest: string;
  nonce: string | null;
  now: number;
}

export interface Decision {
  allow: boolean;
  reason: string;
  id: string | null;
}

const KIND_ORDER: Record<ControlRecord['kind'], number> = {
  issue: 0,
  consumed: 1,
  cancel: 2,
  arm: 3,
};

/** Apply control records. Wrong uids are ignored. Consumed tickets stay consumed. */
export function applyControls(
  tickets: Map<string, Ticket>,
  records: readonly ControlRecord[],
): number {
  const readable = records.filter((record) => typeof record.id === 'string');
  const ordered = [...readable].sort(
    (left, right) =>
      KIND_ORDER[left.kind] - KIND_ORDER[right.kind] || left.id.localeCompare(right.id),
  );
  let ignored = records.length - readable.length;
  for (const record of ordered) {
    if (record.kind === 'issue') {
      if (record.uid !== AUTHORIZER_UID || !record.digest || record.expiresAt === undefined) {
        ignored += 1;
        continue;
      }
      if (!tickets.has(record.id)) {
        tickets.set(record.id, {
          id: record.id,
          digest: record.digest,
          expiresAt: record.expiresAt,
          nonce: null,
          cancelled: false,
          cancelReason: null,
          consumed: false,
        });
      }
      continue;
    }
    if (record.kind === 'consumed') {
      if (record.uid !== GATE_UID) {
        ignored += 1;
        continue;
      }
      const ticket = tickets.get(record.id);
      if (ticket) {
        ticket.consumed = true;
        if (record.nonce) ticket.nonce = record.nonce;
      }
      continue;
    }
    if (record.kind === 'cancel') {
      if (record.uid !== AUTHORIZER_UID && record.uid !== EXECUTOR_UID) {
        ignored += 1;
        continue;
      }
      const ticket = tickets.get(record.id);
      if (!ticket) continue;
      ticket.cancelled = true;
      ticket.cancelReason = record.reason ?? 'cancelled';
      continue;
    }
    if (record.uid !== EXECUTOR_UID || !record.nonce || !record.digest) {
      ignored += 1;
      continue;
    }
    const ticket = tickets.get(record.id);
    if (!ticket || ticket.consumed || ticket.digest !== record.digest) continue;
    ticket.nonce = record.nonce;
  }
  return ignored;
}

export function decide(tickets: ReadonlyMap<string, Ticket>, request: WireRequest): Decision {
  const matches = [...tickets.values()].filter((ticket) => ticket.digest === request.digest);
  const armed = matches.find((ticket) => ticket.nonce !== null && ticket.nonce === request.nonce);
  if (armed) {
    if (armed.cancelled) return { allow: false, reason: 'cancelled', id: armed.id };
    if (armed.expiresAt <= request.now) return { allow: false, reason: 'expired', id: armed.id };
    if (armed.consumed) return { allow: false, reason: 'consumed', id: armed.id };
    return { allow: true, reason: 'forward', id: armed.id };
  }
  if (matches.length > 0) return { allow: false, reason: 'not-armed', id: matches[0].id };
  return { allow: false, reason: 'no-ticket', id: null };
}

/** Issue, arm, consume, and cancel use the role uids. Callers do not choose them. */
export function issueTicket(
  tickets: Map<string, Ticket>,
  input: { readonly id: string; readonly digest: string; readonly expiresAt: number },
): void {
  applyControls(tickets, [
    {
      kind: 'issue',
      uid: AUTHORIZER_UID,
      id: input.id,
      digest: input.digest,
      expiresAt: input.expiresAt,
    },
  ]);
}

export function armTicket(
  tickets: Map<string, Ticket>,
  input: { readonly id: string; readonly digest: string; readonly nonce: string },
): void {
  applyControls(tickets, [
    {
      kind: 'arm',
      uid: EXECUTOR_UID,
      id: input.id,
      digest: input.digest,
      nonce: input.nonce,
    },
  ]);
}

export function consumeTicket(
  tickets: Map<string, Ticket>,
  input: { readonly id: string; readonly nonce: string },
): void {
  applyControls(tickets, [{ kind: 'consumed', uid: GATE_UID, id: input.id, nonce: input.nonce }]);
}

export function cancelTicket(
  tickets: Map<string, Ticket>,
  input: { readonly id: string; readonly reason: string },
): void {
  applyControls(tickets, [
    { kind: 'cancel', uid: AUTHORIZER_UID, id: input.id, reason: input.reason },
  ]);
}
