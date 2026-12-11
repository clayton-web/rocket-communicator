-- One stop latch per organization. stop_everything, kill, and shutdown insert
-- a row. Nothing in the host updates or deletes it. The owner removes the row
-- with SQL when work should resume.
--
-- D006 / D166 deny-by-default. No permissive policy.

CREATE TABLE "execution_org_stop" (
    "organization_id" VARCHAR(64) NOT NULL,
    "reason" VARCHAR(32) NOT NULL,
    "set_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "execution_org_stop_pkey" PRIMARY KEY ("organization_id"),
    CONSTRAINT "execution_org_stop_reason_check" CHECK (
        "reason" IN ('stop_everything', 'kill', 'shutdown')
    )
);

ALTER TABLE "execution_org_stop" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "execution_org_stop" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "execution_org_stop" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "execution_org_stop" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
