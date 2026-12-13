-- Restricted grants for the Step 6 execution worker, which runs as rocket_runner.
-- Each grant is a statement the worker in packages/execution-host makes, or one
-- the @aicaa/db calls it uses make. UPDATE is column-level.
--
-- Organization binding: the table owner writes one row per role in
-- execution_runner_org. rocket_runner can read only its own row and cannot
-- write the table. Every rocket_runner policy compares organization_id with
-- that row, so a client setting cannot choose the organization. A worker whose
-- ROCKET_ORGANIZATION_ID differs from the binding reads nothing and cannot write.
--
-- This migration does not give rocket_runner LOGIN or a password. The owner
-- does that on the hosted database. No DELETE or TRUNCATE on any table.

CREATE TABLE "execution_runner_org" (
    "role_name" VARCHAR(63) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,

    CONSTRAINT "execution_runner_org_pkey" PRIMARY KEY ("role_name")
);

ALTER TABLE "execution_runner_org" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "execution_runner_org" FROM PUBLIC;
GRANT SELECT ON TABLE "execution_runner_org" TO rocket_runner;
CREATE POLICY "execution_runner_org_self" ON "execution_runner_org"
    FOR SELECT TO rocket_runner
    USING ("role_name" = current_user);

-- Invoker function: it reads the binding as the calling role, so rocket_runner
-- sees only its own row. The table owner gets NULL, which no policy matches.
CREATE FUNCTION "execution_runner_org_id"() RETURNS VARCHAR
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT "organization_id" FROM "execution_runner_org" WHERE "role_name" = current_user
$$;

REVOKE ALL ON FUNCTION "execution_runner_org_id"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "execution_runner_org_id"() TO rocket_runner;

-- Liveness and task runs had no organization. The default fills it from the
-- binding for rocket_runner. Rows the owner writes stay NULL and are not visible to it.
ALTER TABLE "execution_host_liveness"
    ADD COLUMN "organization_id" VARCHAR(64) DEFAULT "execution_runner_org_id"();
ALTER TABLE "execution_task_run"
    ADD COLUMN "organization_id" VARCHAR(64) DEFAULT "execution_runner_org_id"();

-- core_request: find, create when absent, and close the Step 6 request.
GRANT SELECT, INSERT ON TABLE "core_request" TO rocket_runner;
GRANT UPDATE ("status", "updated_at") ON TABLE "core_request" TO rocket_runner;
CREATE POLICY "core_request_runner_select" ON "core_request"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_request_runner_insert" ON "core_request"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_request_runner_update" ON "core_request"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()))
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- core_execution: create, finish, and record a preserved outcome.
GRANT SELECT, INSERT ON TABLE "core_execution" TO rocket_runner;
GRANT UPDATE (
    "status", "completed_at", "duration_ms", "outcome_kind", "verification_reference",
    "error_class", "step_count", "attempt", "is_retry"
) ON TABLE "core_execution" TO rocket_runner;
CREATE POLICY "core_execution_runner_select" ON "core_execution"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_execution_runner_insert" ON "core_execution"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_execution_runner_update" ON "core_execution"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()))
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- core_usage_record: reserve, settle, release, and reconcile spend.
GRANT SELECT, INSERT ON TABLE "core_usage_record" TO rocket_runner;
GRANT UPDATE (
    "commitment_state", "measurement_class", "pricing_version", "currency", "cost_amount"
) ON TABLE "core_usage_record" TO rocket_runner;
CREATE POLICY "core_usage_record_runner_select" ON "core_usage_record"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_usage_record_runner_insert" ON "core_usage_record"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_usage_record_runner_update" ON "core_usage_record"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()))
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- core_audit_event: append only. SELECT is what INSERT ... RETURNING needs.
GRANT SELECT, INSERT ON TABLE "core_audit_event" TO rocket_runner;
CREATE POLICY "core_audit_event_runner_select" ON "core_audit_event"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_audit_event_runner_insert" ON "core_audit_event"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- core_approval: read the owner's decision and claim it once. A claimed row
-- cannot be claimed again or released by this role.
GRANT SELECT ON TABLE "core_approval" TO rocket_runner;
GRANT UPDATE ("host_claimed_task_id") ON TABLE "core_approval" TO rocket_runner;
CREATE POLICY "core_approval_runner_select" ON "core_approval"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "core_approval_runner_claim" ON "core_approval"
    FOR UPDATE TO rocket_runner
    USING (
        "organization_id" = (SELECT "execution_runner_org_id"())
        AND "decision" = 'approved'
        AND "consumed_at" IS NOT NULL
        AND "host_claimed_task_id" IS NULL
    )
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()) AND "host_claimed_task_id" IS NOT NULL);

-- execution_task_queue: claim, lease, run, finish. The server enqueues, so no
-- INSERT. Only live rows can change, and nothing goes back to queued.
GRANT SELECT ON TABLE "execution_task_queue" TO rocket_runner;
GRANT UPDATE ("status", "lease_owner", "lease_expires_at", "updated_at")
    ON TABLE "execution_task_queue" TO rocket_runner;
CREATE POLICY "execution_task_queue_runner_select" ON "execution_task_queue"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_task_queue_runner_update" ON "execution_task_queue"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()) AND "status" IN ('queued', 'leased', 'running'))
    WITH CHECK (
        "organization_id" = (SELECT "execution_runner_org_id"())
        AND "status" IN ('leased', 'running', 'finished', 'interrupted', 'refused', 'cancelled')
    );

-- execution_host_liveness: heartbeat upsert.
GRANT SELECT, INSERT ON TABLE "execution_host_liveness" TO rocket_runner;
GRANT UPDATE ("recorded_at", "graceful_stop_at", "slot_count", "busy_slots", "waiting_tasks")
    ON TABLE "execution_host_liveness" TO rocket_runner;
CREATE POLICY "execution_host_liveness_runner_select" ON "execution_host_liveness"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_host_liveness_runner_insert" ON "execution_host_liveness"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_host_liveness_runner_update" ON "execution_host_liveness"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()))
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- The worker writes graceful_stop_at back unchanged. rocket_runner cannot
-- clear or move a recorded graceful stop. The owner clears it with the SQL in
-- docs/DEPLOYMENT.md, so a restart cannot override a stop.
CREATE FUNCTION "execution_host_liveness_keep_stop"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF current_user = 'rocket_runner'
       AND OLD.graceful_stop_at IS NOT NULL
       AND NEW.graceful_stop_at IS DISTINCT FROM OLD.graceful_stop_at THEN
        RAISE EXCEPTION 'graceful_stop_at stays until the owner clears it'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "execution_host_liveness_keep_stop"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "execution_host_liveness_keep_stop"() TO rocket_runner;

CREATE TRIGGER "execution_host_liveness_keep_stop_trg"
    BEFORE UPDATE ON "execution_host_liveness"
    FOR EACH ROW
    EXECUTE FUNCTION "execution_host_liveness_keep_stop"();

-- execution_task_run: per-slot run upsert.
GRANT SELECT, INSERT ON TABLE "execution_task_run" TO rocket_runner;
GRANT UPDATE (
    "status", "slot_index", "stop_reason", "profile_dir", "run_dir", "uid_start",
    "uid_count", "restarted_from", "updated_at"
) ON TABLE "execution_task_run" TO rocket_runner;
CREATE POLICY "execution_task_run_runner_select" ON "execution_task_run"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_task_run_runner_insert" ON "execution_task_run"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_task_run_runner_update" ON "execution_task_run"
    FOR UPDATE TO rocket_runner
    USING ("organization_id" = (SELECT "execution_runner_org_id"()))
    WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- execution_org_stop: read the latch and set it. No UPDATE or DELETE, so this
-- role cannot lift a stop.
GRANT SELECT, INSERT ON TABLE "execution_org_stop" TO rocket_runner;
CREATE POLICY "execution_org_stop_runner_select" ON "execution_org_stop"
    FOR SELECT TO rocket_runner USING ("organization_id" = (SELECT "execution_runner_org_id"()));
CREATE POLICY "execution_org_stop_runner_insert" ON "execution_org_stop"
    FOR INSERT TO rocket_runner WITH CHECK ("organization_id" = (SELECT "execution_runner_org_id"()));

-- core_action_event: the existing INSERT and SELECT grants stay. Both policies
-- are now scoped to the bound organization. SELECT adds the gate evidence kinds
-- the stop path reads, so a gated action is recorded outcome_uncertain and is
-- not offered for release.
DROP POLICY "core_action_event_runner_insert" ON "core_action_event";
CREATE POLICY "core_action_event_runner_insert" ON "core_action_event"
    FOR INSERT TO rocket_runner
    WITH CHECK (
        "organization_id" = (SELECT "execution_runner_org_id"())
        AND (
            ("actor_role" = 'executor' AND "kind" = 'action_prepared')
            OR (
                "actor_role" = 'executor'
                AND "kind" = 'consequential_outcome'
                AND "decision" IN ('dispatched', 'outcome_uncertain', 'released')
            )
            OR (
                "actor_role" = 'verifier'
                AND "kind" = 'consequential_outcome'
                AND "decision" = 'completed_verified'
            )
        )
    );

DROP POLICY "core_action_event_runner_select" ON "core_action_event";
CREATE POLICY "core_action_event_runner_select" ON "core_action_event"
    FOR SELECT TO rocket_runner
    USING (
        "organization_id" = (SELECT "execution_runner_org_id"())
        AND "kind" IN (
            'action_prepared', 'approval', 'ticket_issued', 'ticket_consumed',
            'gate_dispatch', 'consequential_outcome'
        )
    );
