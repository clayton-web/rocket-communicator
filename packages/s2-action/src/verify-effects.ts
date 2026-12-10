export interface EffectRecord {
  kind: 'effect';
  method: string;
  path: string;
  bodySha256: string;
  cookieSha256: string;
  contentType: string;
}

export interface GateRecord {
  decision: string;
  reason?: string;
  digest?: string;
  method?: string;
  url?: string;
  bodySha256?: string;
  cookieSha256?: string;
  contentType?: string;
  path?: string;
}

/**
 * Match fixture effects to gate forwards.
 * `issuedDigests` is the set the authorizer issued. An executor claim is not enough.
 */
export function matchEffects(
  effects: readonly EffectRecord[],
  gate: readonly GateRecord[],
  issuedDigests: ReadonlySet<string>,
): { ok: true } | { ok: false; reason: string } {
  const forwards = gate.filter((record) => record.decision === 'forward');
  for (const forward of forwards) {
    if (!forward.digest || !issuedDigests.has(forward.digest)) {
      return { ok: false, reason: 'unissued-forward' };
    }
  }
  const used = new Set<number>();
  for (const effect of effects) {
    const index = forwards.findIndex((forward, forwardIndex) => {
      if (used.has(forwardIndex)) return false;
      if (!forward.url || !forward.url.endsWith(effect.path)) return false;
      return (
        forward.method === effect.method &&
        forward.bodySha256 === effect.bodySha256 &&
        forward.cookieSha256 === effect.cookieSha256 &&
        forward.contentType === effect.contentType
      );
    });
    if (index < 0) return { ok: false, reason: 'unmatched-effect' };
    used.add(index);
  }
  if (used.size !== forwards.length) return { ok: false, reason: 'unmatched-forward' };
  return { ok: true };
}
