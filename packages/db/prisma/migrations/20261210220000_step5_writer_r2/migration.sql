-- ---------------------------------------------------------------------------
-- Step 5 writer r2. Local and CI Postgres only.
-- A released action cannot receive a gate dispatch, same as a consumption.
-- Do not apply this migration to a hosted database without a separate
-- production-activation approval.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "core_action_event_outcome_transition"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    prior text;
    gate_evidence boolean;
    matched boolean;
    refusal text;
BEGIN
    IF NEW.kind IN ('ticket_consumed', 'gate_dispatch') THEN
        PERFORM pg_advisory_xact_lock(hashtext(NEW.organization_id), hashtext(NEW.action_id));
        IF EXISTS (
            SELECT 1 FROM "core_action_event"
            WHERE "organization_id" = NEW.organization_id
              AND "action_id" = NEW.action_id
              AND "kind" = 'consequential_outcome'
              AND "decision" = 'released'
        ) THEN
            refusal := CASE
                WHEN NEW.kind = 'ticket_consumed' THEN 'ticket consumption refuses a released action'
                ELSE 'gate dispatch refuses a released action'
            END;
            RAISE EXCEPTION '%', refusal USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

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

    SELECT EXISTS (
        SELECT 1 FROM "core_action_event"
        WHERE "organization_id" = NEW.organization_id
          AND "action_id" = NEW.action_id
          AND "kind" IN ('ticket_issued', 'ticket_consumed', 'gate_dispatch')
    ) INTO gate_evidence;

    IF NEW.decision = 'released' AND gate_evidence THEN
        RAISE EXCEPTION 'released refuses gate evidence; record outcome_uncertain'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.decision = 'completed_verified' THEN
        IF NEW.actor_role <> 'verifier' THEN
            RAISE EXCEPTION 'completed_verified requires the verifier role'
                USING ERRCODE = '23514';
        END IF;
        SELECT EXISTS (
            SELECT 1 FROM "core_action_event"
            WHERE "organization_id" = NEW.organization_id
              AND "action_id" = NEW.action_id
              AND "kind" = 'verification'
              AND "decision" = 'matched'
        ) INTO matched;
        IF NOT matched THEN
            RAISE EXCEPTION 'completed_verified requires a matched verification'
                USING ERRCODE = '23514';
        END IF;
    END IF;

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
