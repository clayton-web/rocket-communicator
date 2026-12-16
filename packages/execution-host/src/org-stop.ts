import { createCoreAuditEvent, type DbClient, type ReservationOverrun } from '@aicaa/db';

export type OrgStopReason = 'stop_everything' | 'kill' | 'shutdown';

export async function readOrgStop(
  db: DbClient,
  organizationId: string,
): Promise<{ reason: string; setAt: Date } | null> {
  const rows = await db.$queryRawUnsafe<Array<{ reason: string; set_at: Date }>>(
    `SELECT "reason", "set_at" FROM "execution_org_stop" WHERE "organization_id" = $1`,
    organizationId,
  );
  const row = rows[0];
  if (!row) return null;
  const setAt = row.set_at instanceof Date ? row.set_at : new Date(row.set_at);
  return { reason: row.reason, setAt };
}

/** Insert the latch if absent. A second reason does not replace the first, and this never deletes. */
export async function setOrgStop(
  db: DbClient,
  organizationId: string,
  reason: OrgStopReason,
  at: Date,
): Promise<void> {
  await db.$executeRawUnsafe(
    `
    INSERT INTO "execution_org_stop" ("organization_id", "reason", "set_at")
    VALUES ($1, $2, $3::timestamptz)
    ON CONFLICT ("organization_id") DO NOTHING
    `,
    organizationId,
    reason,
    at.toISOString(),
  );
}

/**
 * Review F8: a call whose calculated actual came out above its reservation. Latch the
 * organization first, then record the anomaly. The existing stop_everything reason keeps
 * the execution_org_stop check constraint unchanged; the owner clears the row with SQL
 * after review. Every later call is refused, so one call's overrun is the bound.
 */
export async function recordSpendOverrun(
  db: DbClient,
  organizationId: string,
  input: {
    requestId: string;
    executionId: string;
    callSequence: number;
    overrun: ReservationOverrun;
  },
  at: Date = new Date(),
): Promise<void> {
  await setOrgStop(db, organizationId, 'stop_everything', at);
  await createCoreAuditEvent(db, {
    organizationId,
    actorKind: 'system',
    ownerId: null,
    action: 'spend_reservation_overrun',
    outcome: 'recorded',
    requestId: input.requestId,
    executionId: input.executionId,
    correlationId: null,
    note: JSON.stringify({
      callSequence: input.callSequence,
      reservedUsd: input.overrun.reservedUsd,
      actualUsd: input.overrun.actualUsd,
      orgStop: 'stop_everything',
    }),
  });
}
