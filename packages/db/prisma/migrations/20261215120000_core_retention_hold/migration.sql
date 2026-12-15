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

-- Operational hold and purge functions (Director ruling pt5u items 1 and 2).
-- SECURITY INVOKER: they run with the caller's rights. Only the table owner
-- (the service role / postgres on the hosted database) can call them; EXECUTE is
-- revoked from PUBLIC and from every restricted or client role that exists.
-- Each call writes one append-only core_audit_event row (actor_kind 'operator').

CREATE FUNCTION "core_place_retention_hold"(
    p_organization_id VARCHAR,
    p_request_id VARCHAR,
    p_reason VARCHAR,
    p_actor VARCHAR
) RETURNS VARCHAR
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_event VARCHAR := 'ca_hold_' || replace(gen_random_uuid()::text, '-', '');
BEGIN
    IF p_reason IS NULL OR p_reason NOT IN ('legal', 'professional') THEN
        RAISE EXCEPTION 'Unknown conversation hold reason.' USING ERRCODE = '22023';
    END IF;
    IF p_actor IS NULL OR length(btrim(p_actor)) = 0 OR length(p_actor) > 64 THEN
        RAISE EXCEPTION 'A hold needs an actor of 1 to 64 characters.' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM "core_request"
        WHERE "id" = p_request_id AND "organization_id" = p_organization_id
    ) THEN
        RAISE EXCEPTION 'Core request was not found in this organization.' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO "core_retention_hold" (
        "organization_id", "request_id", "reason", "placed_by", "placed_at", "released_at", "released_by"
    ) VALUES (p_organization_id, p_request_id, p_reason, p_actor, now(), NULL, NULL)
    ON CONFLICT ("organization_id", "request_id") DO UPDATE SET
        "reason" = EXCLUDED."reason",
        "placed_by" = EXCLUDED."placed_by",
        "placed_at" = EXCLUDED."placed_at",
        "released_at" = NULL,
        "released_by" = NULL;
    INSERT INTO "core_audit_event" (
        "id", "organization_id", "actor_kind", "action", "outcome", "request_id", "note", "recorded_at"
    ) VALUES (
        v_event, p_organization_id, 'operator', 'retention_hold_placed', 'recorded', p_request_id,
        json_build_object('by', p_actor, 'reason', p_reason)::text, now()
    );
    RETURN v_event;
END
$$;

-- Releasing keeps the row (released_at, released_by). Returns NULL when no hold is active.
CREATE FUNCTION "core_release_retention_hold"(
    p_organization_id VARCHAR,
    p_request_id VARCHAR,
    p_actor VARCHAR
) RETURNS VARCHAR
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_event VARCHAR := 'ca_hold_' || replace(gen_random_uuid()::text, '-', '');
    v_reason VARCHAR;
BEGIN
    IF p_actor IS NULL OR length(btrim(p_actor)) = 0 OR length(p_actor) > 64 THEN
        RAISE EXCEPTION 'A release needs an actor of 1 to 64 characters.' USING ERRCODE = '22023';
    END IF;
    UPDATE "core_retention_hold"
    SET "released_at" = now(), "released_by" = p_actor
    WHERE "organization_id" = p_organization_id
      AND "request_id" = p_request_id
      AND "released_at" IS NULL
    RETURNING "reason" INTO v_reason;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    INSERT INTO "core_audit_event" (
        "id", "organization_id", "actor_kind", "action", "outcome", "request_id", "note", "recorded_at"
    ) VALUES (
        v_event, p_organization_id, 'operator', 'retention_hold_released', 'recorded', p_request_id,
        json_build_object('by', p_actor, 'reason', v_reason)::text, now()
    );
    RETURN v_event;
END
$$;

-- Redacts raw conversation text of finished, unheld requests in one organization
-- created more than 90 days before p_now. Only two text fields change:
-- execution_task_queue.turns (to one marker element) and the step6_answer
-- core_audit_event.note (to a marker). No row is deleted and no other column of
-- an audit row changes. Both markers carry the run's audit event id, so a run is
-- verifiable. p_now may not be in the future.
CREATE FUNCTION "core_purge_expired_conversation_text"(
    p_organization_id VARCHAR,
    p_actor VARCHAR,
    p_now TIMESTAMPTZ DEFAULT now(),
    p_limit INTEGER DEFAULT 500
) RETURNS TABLE (
    "audit_event_id" VARCHAR,
    "queue_rows_redacted" INTEGER,
    "answers_redacted" INTEGER,
    "request_ids_sha256" TEXT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_event VARCHAR := 'ca_purge_' || replace(gen_random_uuid()::text, '-', '');
    v_cutoff TIMESTAMPTZ;
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 500);
    v_queue VARCHAR[];
    v_queue_requests VARCHAR[];
    v_answers VARCHAR[];
    v_answer_requests VARCHAR[];
    v_hash TEXT;
    v_count INTEGER;
BEGIN
    IF p_actor IS NULL OR length(btrim(p_actor)) = 0 OR length(p_actor) > 64 THEN
        RAISE EXCEPTION 'A purge needs an actor of 1 to 64 characters.' USING ERRCODE = '22023';
    END IF;
    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'A purge needs an organization.' USING ERRCODE = '22023';
    END IF;
    IF p_now IS NULL OR p_now > now() THEN
        RAISE EXCEPTION 'A purge cannot use a future time.' USING ERRCODE = '22023';
    END IF;
    v_cutoff := p_now - interval '90 days';

    CREATE TEMP TABLE IF NOT EXISTS core_purge_expired (id VARCHAR PRIMARY KEY) ON COMMIT DROP;
    TRUNCATE core_purge_expired;
    INSERT INTO core_purge_expired (id)
    SELECT r."id" FROM "core_request" AS r
    WHERE r."organization_id" = p_organization_id
      AND r."created_at" < v_cutoff
      AND r."status" NOT IN ('pending', 'running', 'awaiting_approval')
      AND NOT EXISTS (
          SELECT 1 FROM "core_retention_hold" AS h
          WHERE h."organization_id" = r."organization_id"
            AND h."request_id" = r."id"
            AND h."released_at" IS NULL
      );

    SELECT array_agg(s."id"), array_agg(s."task_id") INTO v_queue, v_queue_requests
    FROM (
        SELECT q."id", q."task_id" FROM "execution_task_queue" AS q
        JOIN core_purge_expired AS e ON e."id" = q."task_id"
        WHERE q."organization_id" = p_organization_id
          AND q."capability_id" = 'step6.readonly'
          AND q."control" IS NULL
          AND q."status" NOT IN ('queued', 'leased', 'running')
          AND (q."turns" -> 0 -> 'retentionPurge') IS NULL
        ORDER BY q."id"
        LIMIT v_limit
        FOR UPDATE OF q
    ) AS s;
    UPDATE "execution_task_queue"
    SET "turns" = jsonb_build_array(jsonb_build_object('retentionPurge', v_event)),
        "updated_at" = p_now
    WHERE "id" = ANY (COALESCE(v_queue, ARRAY[]::VARCHAR[]));

    SELECT array_agg(s."id"), array_agg(s."request_id") INTO v_answers, v_answer_requests
    FROM (
        SELECT a."id", a."request_id" FROM "core_audit_event" AS a
        JOIN core_purge_expired AS e ON e."id" = a."request_id"
        WHERE a."organization_id" = p_organization_id
          AND a."action" = 'step6_answer'
          AND a."note" !~ '^\[redacted: conversation retention ca_purge_[0-9a-f]{32}\]$'
        ORDER BY a."id"
        LIMIT v_limit
        FOR UPDATE OF a
    ) AS s;
    UPDATE "core_audit_event"
    SET "note" = '[redacted: conversation retention ' || v_event || ']'
    WHERE "id" = ANY (COALESCE(v_answers, ARRAY[]::VARCHAR[]));

    SELECT encode(sha256(convert_to(COALESCE(string_agg(x, ',' ORDER BY x), ''), 'UTF8')), 'hex'), COUNT(*)
    INTO v_hash, v_count
    FROM (
        SELECT DISTINCT unnest(
            COALESCE(v_queue_requests, ARRAY[]::VARCHAR[]) || COALESCE(v_answer_requests, ARRAY[]::VARCHAR[])
        ) AS x
    ) AS ids;

    INSERT INTO "core_audit_event" (
        "id", "organization_id", "actor_kind", "action", "outcome", "note", "recorded_at"
    ) VALUES (
        v_event, p_organization_id, 'operator', 'conversation_text_purged', 'recorded',
        json_build_object(
            'by', p_actor,
            'cutoff', to_char(v_cutoff AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'retentionDays', 90,
            'queueRowsRedacted', COALESCE(cardinality(v_queue), 0),
            'answersRedacted', COALESCE(cardinality(v_answers), 0),
            'requestCount', v_count,
            'requestIdsSha256', v_hash
        )::text,
        p_now
    );

    RETURN QUERY SELECT v_event, COALESCE(cardinality(v_queue), 0), COALESCE(cardinality(v_answers), 0), v_hash;
END
$$;

REVOKE ALL ON FUNCTION "core_place_retention_hold"(VARCHAR, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION "core_release_retention_hold"(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION "core_purge_expired_conversation_text"(VARCHAR, VARCHAR, TIMESTAMPTZ, INTEGER) FROM PUBLIC;

DO $$
DECLARE
    r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'rocket_runner', 's2_authorizer', 's2_executor', 's2_gate', 's2_verifier'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION "core_place_retention_hold"(VARCHAR, VARCHAR, VARCHAR, VARCHAR) FROM %I', r);
            EXECUTE format('REVOKE ALL ON FUNCTION "core_release_retention_hold"(VARCHAR, VARCHAR, VARCHAR) FROM %I', r);
            EXECUTE format('REVOKE ALL ON FUNCTION "core_purge_expired_conversation_text"(VARCHAR, VARCHAR, TIMESTAMPTZ, INTEGER) FROM %I', r);
        END IF;
    END LOOP;
END $$;
