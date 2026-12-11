import type { DbClient } from '@aicaa/db';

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
