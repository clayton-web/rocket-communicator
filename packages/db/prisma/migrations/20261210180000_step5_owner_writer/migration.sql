-- ---------------------------------------------------------------------------
-- Step 5 production writer. Additive. Local and CI Postgres only.
-- Does not alter communicator tables. Do not apply this migration to a
-- hosted database without a separate production-activation approval.
--
-- rocket_runner is NOLOGIN and has no password. It may insert one prepared
-- row and a consequential outcome. It cannot approve, update, delete, or
-- choose recorded_at. The database clock overwrites recorded_at for that role.
-- ---------------------------------------------------------------------------

ALTER TABLE "core_action_event" DROP CONSTRAINT "core_action_event_kind_check";
ALTER TABLE "core_action_event" ADD CONSTRAINT "core_action_event_kind_check" CHECK (
    "kind" IN (
        'action_prepared',
        'approval',
        'ticket_issued',
        'ticket_consumed',
        'gate_dispatch',
        'verification',
        'security_stop',
        'consequential_outcome'
    )
);

ALTER TABLE "core_action_event" DROP CONSTRAINT "core_action_event_role_kind_check";
ALTER TABLE "core_action_event" ADD CONSTRAINT "core_action_event_role_kind_check" CHECK (
    ("actor_role" = 'authorizer' AND "kind" IN ('action_prepared', 'approval', 'ticket_issued'))
    OR ("actor_role" = 'executor' AND "kind" IN ('action_prepared', 'consequential_outcome'))
    OR ("actor_role" = 'gate' AND "kind" IN ('ticket_consumed', 'gate_dispatch'))
    OR ("actor_role" = 'verifier' AND "kind" IN ('verification', 'security_stop'))
);

ALTER TABLE "core_action_event" ADD CONSTRAINT "core_action_event_outcome_check" CHECK (
    "kind" <> 'consequential_outcome'
    OR "decision" IN ('dispatched', 'completed_verified', 'outcome_uncertain', 'released')
);

-- One prepared row per core request. decision stores that request id.
-- NULL decision stays allowed for imported history rows.
CREATE UNIQUE INDEX "core_action_event_one_prepared_request"
    ON "core_action_event" ("organization_id", "decision")
    WHERE "kind" = 'action_prepared' AND "decision" IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        CREATE ROLE rocket_runner NOLOGIN NOINHERIT;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO rocket_runner;
GRANT INSERT, SELECT ON TABLE "core_action_event" TO rocket_runner;
GRANT EXECUTE ON FUNCTION "core_action_event_chain"() TO rocket_runner;
GRANT EXECUTE ON FUNCTION "core_action_event_forbid_mutation"() TO rocket_runner;
GRANT rocket_runner TO CURRENT_USER;

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "core_action_event" FROM rocket_runner;

CREATE POLICY "core_action_event_runner_insert" ON "core_action_event"
    FOR INSERT TO rocket_runner
    WITH CHECK (
        ("actor_role" = 'executor' AND "kind" = 'action_prepared')
        OR (
            "actor_role" = 'executor'
            AND "kind" = 'consequential_outcome'
            AND "decision" IN ('dispatched', 'completed_verified', 'outcome_uncertain', 'released')
        )
    );

CREATE POLICY "core_action_event_runner_select" ON "core_action_event"
    FOR SELECT TO rocket_runner
    USING ("kind" IN ('action_prepared', 'consequential_outcome', 'approval'));

-- Invoker function. current_user is the role that issued the INSERT, so
-- SET ROLE rocket_runner cannot supply recorded_at. The table owner still can,
-- which is how a test ages a row. The chain trigger does not read this column.
CREATE FUNCTION "core_action_event_runner_clock"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF current_user = 'rocket_runner' THEN
        NEW.recorded_at := clock_timestamp();
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "core_action_event_runner_clock"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "core_action_event_runner_clock"() TO rocket_runner;
GRANT EXECUTE ON FUNCTION "core_action_event_runner_clock"()
    TO s2_authorizer, s2_executor, s2_gate, s2_verifier;

CREATE TRIGGER "core_action_event_runner_clock_trg"
    BEFORE INSERT ON "core_action_event"
    FOR EACH ROW
    EXECUTE FUNCTION "core_action_event_runner_clock"();

-- Append-only outcome transitions. A dispatched or uncertain action cannot be
-- released or dispatched again. Reconciliation of uncertainty is completed_verified only.
CREATE FUNCTION "core_action_event_outcome_transition"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    prior text;
BEGIN
    IF NEW.kind <> 'consequential_outcome' THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext(NEW.organization_id), hashtext(NEW.action_id));
    SELECT "decision" INTO prior
    FROM "core_action_event"
    WHERE "organization_id" = NEW.organization_id
      AND "action_id" = NEW.action_id
      AND "kind" = 'consequential_outcome'
    ORDER BY "seq" DESC
    LIMIT 1;
    IF NOT (
        (prior IS NULL AND NEW.decision IN (
            'dispatched', 'completed_verified', 'outcome_uncertain', 'released'
        ))
        OR (prior = 'dispatched' AND NEW.decision IN ('completed_verified', 'outcome_uncertain'))
        OR (prior = 'outcome_uncertain' AND NEW.decision = 'completed_verified')
    ) THEN
        RAISE EXCEPTION 'consequential outcome cannot change from % to %',
            COALESCE(prior, 'none'), NEW.decision
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION "core_action_event_outcome_transition"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "core_action_event_outcome_transition"() TO rocket_runner;
GRANT EXECUTE ON FUNCTION "core_action_event_outcome_transition"()
    TO s2_authorizer, s2_executor, s2_gate, s2_verifier;

CREATE TRIGGER "core_action_event_outcome_trg"
    BEFORE INSERT ON "core_action_event"
    FOR EACH ROW
    EXECUTE FUNCTION "core_action_event_outcome_transition"();
