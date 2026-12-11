-- Control rows share a task id with the task they name. The full unique
-- index rejected cancel, approve, and redirect with 23505. Task rows stay
-- unique. Control rows are not part of that key.
--
-- D006 / D166 deny-by-default. No permissive policy. The table owner bypasses
-- RLS, which is how the server reaches these tables. rocket_runner and the
-- s2 roles keep only their existing core_action_event grants.

DROP INDEX "execution_task_queue_org_task_idx";

CREATE UNIQUE INDEX "execution_task_queue_org_task_idx"
    ON "execution_task_queue" ("organization_id", "task_id")
    WHERE "capability_id" <> 'control';

ALTER TABLE "execution_task_queue" ADD COLUMN "action_kind" VARCHAR(32);
ALTER TABLE "execution_task_queue" ADD COLUMN "http_method" VARCHAR(16);
ALTER TABLE "execution_task_queue" ADD COLUMN "target_url" VARCHAR(512);
ALTER TABLE "execution_task_queue" ADD COLUMN "recipient" VARCHAR(256);
ALTER TABLE "execution_task_queue" ADD COLUMN "thread_ref" VARCHAR(256);
ALTER TABLE "execution_task_queue" ADD COLUMN "approval_id" VARCHAR(64);

ALTER TABLE "core_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "core_execution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "core_usage_record" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "core_audit_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "core_approval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "execution_host_liveness" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "execution_task_run" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "execution_task_queue" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "core_request" FROM PUBLIC;
REVOKE ALL ON TABLE "core_execution" FROM PUBLIC;
REVOKE ALL ON TABLE "core_usage_record" FROM PUBLIC;
REVOKE ALL ON TABLE "core_audit_event" FROM PUBLIC;
REVOKE ALL ON TABLE "core_approval" FROM PUBLIC;
REVOKE ALL ON TABLE "execution_host_liveness" FROM PUBLIC;
REVOKE ALL ON TABLE "execution_task_run" FROM PUBLIC;
REVOKE ALL ON TABLE "execution_task_queue" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "core_request" FROM rocket_runner;
        REVOKE ALL ON TABLE "core_execution" FROM rocket_runner;
        REVOKE ALL ON TABLE "core_usage_record" FROM rocket_runner;
        REVOKE ALL ON TABLE "core_audit_event" FROM rocket_runner;
        REVOKE ALL ON TABLE "core_approval" FROM rocket_runner;
        REVOKE ALL ON TABLE "execution_host_liveness" FROM rocket_runner;
        REVOKE ALL ON TABLE "execution_task_run" FROM rocket_runner;
        REVOKE ALL ON TABLE "execution_task_queue" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "execution_task_queue" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "execution_host_liveness" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
        REVOKE ALL ON TABLE "execution_task_run" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
