-- Provisional 90-day raw conversation retention (Director ruling pt3u item 3,
-- Dec 15, 2026). Additive. One row keeps one request's raw conversation text
-- past the retention period for a legal or professional reason. A release sets
-- released_at; nothing in the application deletes a hold row.
--
-- Old application builds never read this table, so rolling the web or worker
-- back leaves it unused and harmless. Local and CI Postgres only. Do not apply
-- this migration to a hosted database without a separate production-activation
-- approval.
--
-- D006 / D166 deny-by-default. No permissive policy. rocket_runner gets nothing.

CREATE TABLE "core_retention_hold" (
    "organization_id" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "reason" VARCHAR(32) NOT NULL,
    "placed_by" VARCHAR(64) NOT NULL,
    "placed_at" TIMESTAMPTZ(3) NOT NULL,
    "released_at" TIMESTAMPTZ(3),
    "released_by" VARCHAR(64),

    CONSTRAINT "core_retention_hold_pkey" PRIMARY KEY ("organization_id", "request_id"),
    CONSTRAINT "core_retention_hold_reason_check" CHECK ("reason" IN ('legal', 'professional'))
);

ALTER TABLE "core_retention_hold" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "core_retention_hold" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "core_retention_hold" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "core_retention_hold" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
