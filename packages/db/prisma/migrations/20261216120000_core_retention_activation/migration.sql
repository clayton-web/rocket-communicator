-- Activation corrections for conversation retention (Director ruling pt8u §B,
-- accepted with pt9u). Additive: it replaces one function body and adds one.
-- Nothing here schedules anything or enables an extension. The daily schedule
-- (pg_cron) is packages/db/sql/activation/core_retention_schedule.sql, run once,
-- by the owner, at production activation.
--
-- F4  Copied context: a request's raw text expires with its oldest direct
--     context source and is kept while any source is on hold.
-- F11 A finished, expired request whose queue row is still 'queued' has that row
--     redacted and set to 'cancelled' in the same statement. Leased and running
--     rows are skipped and counted in the run's note (queueRowsSkippedActive).
-- F1  core_purge_all_expired_conversation_text(actor): one call purges every
--     organization until nothing is left (bounded), for the scheduler.

CREATE OR REPLACE FUNCTION "core_purge_expired_conversation_text"(
    p_organization_id VARCHAR,
    p_actor VARCHAR,
    p_limit INTEGER DEFAULT 500
) RETURNS TABLE (
    "audit_event_id" VARCHAR,
    "queue_rows_redacted" INTEGER,
    "answers_redacted" INTEGER,
    "request_ids_sha256" TEXT,
    "run_at" TIMESTAMPTZ,
    "cutoff" TEXT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_event VARCHAR := 'ca_purge_' || replace(gen_random_uuid()::text, '-', '');
    v_at TIMESTAMPTZ;
    v_cutoff TIMESTAMPTZ;
    v_cutoff_text TEXT;
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 500);
    v_queue VARCHAR[];
    v_queue_requests VARCHAR[];
    v_answers VARCHAR[];
    v_answer_requests VARCHAR[];
    v_hash TEXT;
    v_count INTEGER;
    v_skipped_active INTEGER;
BEGIN
    IF p_actor IS NULL OR length(btrim(p_actor)) = 0 OR length(p_actor) > 64 THEN
        RAISE EXCEPTION 'A purge needs an actor of 1 to 64 characters.' USING ERRCODE = '22023';
    END IF;
    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'A purge needs an organization.' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('core_retention:' || p_organization_id, 0));
    v_at := date_trunc('milliseconds', clock_timestamp());
    v_cutoff := v_at - interval '2160 hours';
    v_cutoff_text := to_char(v_cutoff AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

    -- Schema-qualified (F10): a table of this name elsewhere on the path is never used.
    CREATE TEMP TABLE IF NOT EXISTS pg_temp.core_purge_expired (id VARCHAR PRIMARY KEY) ON COMMIT DROP;
    TRUNCATE pg_temp.core_purge_expired;
    -- F4: copied context. A request's text holds literal copies of its direct context
    -- sources (core_execution.context_refs.conversationRequestIds for asks; the parent
    -- for older follow-ups that predate context_refs). Its text therefore expires with
    -- its oldest source, and is kept while it or any source is on hold.
    INSERT INTO pg_temp.core_purge_expired (id)
    SELECT r."id" FROM "core_request" AS r
    LEFT JOIN LATERAL (
        SELECT MIN(s."created_at") AS "oldest",
               BOOL_OR(EXISTS (
                   SELECT 1 FROM "core_retention_hold" AS sh
                   WHERE sh."organization_id" = s."organization_id"
                     AND sh."request_id" = s."id"
                     AND sh."released_at" IS NULL
               )) AS "held"
        FROM "core_request" AS s
        WHERE s."organization_id" = r."organization_id"
          AND s."id" IN (
              SELECT jsonb_array_elements_text(e."context_refs" -> 'conversationRequestIds')
              FROM "core_execution" AS e
              WHERE e."organization_id" = r."organization_id"
                AND e."request_id" = r."id"
                AND jsonb_typeof(e."context_refs" -> 'conversationRequestIds') = 'array'
              UNION
              SELECT r."parent_id"
              WHERE r."parent_id" IS NOT NULL
                AND NOT EXISTS (
                    SELECT 1 FROM "core_execution" AS e2
                    WHERE e2."organization_id" = r."organization_id"
                      AND e2."request_id" = r."id"
                      AND jsonb_typeof(e2."context_refs" -> 'conversationRequestIds') = 'array'
                )
          )
    ) AS src ON true
    WHERE r."organization_id" = p_organization_id
      AND LEAST(r."created_at", COALESCE(src."oldest", r."created_at")) < v_cutoff
      AND r."status" NOT IN ('pending', 'running', 'awaiting_approval')
      AND NOT COALESCE(src."held", false)
      AND NOT EXISTS (
          SELECT 1 FROM "core_retention_hold" AS h
          WHERE h."organization_id" = r."organization_id"
            AND h."request_id" = r."id"
            AND h."released_at" IS NULL
      );

    -- A queue row is skipped only when it is exactly one marker element (F6).
    SELECT array_agg(s."id"), array_agg(s."task_id") INTO v_queue, v_queue_requests
    FROM (
        SELECT q."id", q."task_id" FROM "execution_task_queue" AS q
        JOIN pg_temp.core_purge_expired AS e ON e."id" = q."task_id"
        WHERE q."organization_id" = p_organization_id
          AND q."capability_id" = 'step6.readonly'
          AND q."control" IS NULL
          -- F11: a still-queued row of a finished request is redacted and cancelled below.
          AND q."status" NOT IN ('leased', 'running')
          AND NOT COALESCE(
              q."turns" = jsonb_build_array(
                  jsonb_build_object('retentionPurge', q."turns" -> 0 ->> 'retentionPurge')
              )
              AND (q."turns" -> 0 ->> 'retentionPurge') ~ '^ca_purge_[0-9a-f]{32}$',
              false
          )
        ORDER BY q."id"
        LIMIT v_limit
        FOR UPDATE OF q
    ) AS s;
    UPDATE "execution_task_queue"
    SET "turns" = jsonb_build_array(jsonb_build_object('retentionPurge', v_event)),
        "status" = CASE WHEN "status" = 'queued' THEN 'cancelled' ELSE "status" END,
        "lease_owner" = CASE WHEN "status" = 'queued' THEN NULL ELSE "lease_owner" END,
        "lease_expires_at" = CASE WHEN "status" = 'queued' THEN NULL ELSE "lease_expires_at" END,
        "updated_at" = v_at
    WHERE "id" = ANY (COALESCE(v_queue, ARRAY[]::VARCHAR[]));

    -- Rows a worker holds right now are left alone but counted, so nothing is kept
    -- silently. A lease that expires returns the row to queued for the next run.
    SELECT COUNT(*) INTO v_skipped_active
    FROM "execution_task_queue" AS q
    JOIN pg_temp.core_purge_expired AS e ON e."id" = q."task_id"
    WHERE q."organization_id" = p_organization_id
      AND q."capability_id" = 'step6.readonly'
      AND q."control" IS NULL
      AND q."status" IN ('leased', 'running');

    SELECT array_agg(s."id"), array_agg(s."request_id") INTO v_answers, v_answer_requests
    FROM (
        SELECT a."id", a."request_id" FROM "core_audit_event" AS a
        JOIN pg_temp.core_purge_expired AS e ON e."id" = a."request_id"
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
            'cutoff', v_cutoff_text,
            'retentionDays', 90,
            'queueRowsRedacted', COALESCE(cardinality(v_queue), 0),
            'answersRedacted', COALESCE(cardinality(v_answers), 0),
            'requestCount', v_count,
            'requestIdsSha256', v_hash,
            'queueRowsSkippedActive', v_skipped_active
        )::text,
        v_at
    );

    RETURN QUERY SELECT v_event, COALESCE(cardinality(v_queue), 0), COALESCE(cardinality(v_answers), 0), v_hash, v_at, v_cutoff_text;
END
$$;


-- F1: one entry point for a scheduler. Each underlying call is its own attributable,
-- verifiable run (one conversation_text_purged event). Up to 20 calls per organization.
CREATE FUNCTION "core_purge_all_expired_conversation_text"(
    p_actor VARCHAR
) RETURNS TABLE (
    "organization_id" VARCHAR,
    "runs" INTEGER,
    "queue_rows_redacted" INTEGER,
    "answers_redacted" INTEGER
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_org VARCHAR;
    v_runs INTEGER;
    v_queue INTEGER;
    v_answers INTEGER;
    v_q INTEGER;
    v_a INTEGER;
BEGIN
    FOR v_org IN
        SELECT DISTINCT r."organization_id" FROM "core_request" AS r ORDER BY 1
    LOOP
        v_runs := 0;
        v_queue := 0;
        v_answers := 0;
        LOOP
            SELECT p."queue_rows_redacted", p."answers_redacted" INTO v_q, v_a
            FROM "core_purge_expired_conversation_text"(v_org, p_actor, 500) AS p;
            v_runs := v_runs + 1;
            v_queue := v_queue + v_q;
            v_answers := v_answers + v_a;
            EXIT WHEN (v_q = 0 AND v_a = 0) OR v_runs >= 20;
        END LOOP;
        "organization_id" := v_org;
        "runs" := v_runs;
        "queue_rows_redacted" := v_queue;
        "answers_redacted" := v_answers;
        RETURN NEXT;
    END LOOP;
END
$$;

REVOKE ALL ON FUNCTION "core_purge_all_expired_conversation_text"(VARCHAR) FROM PUBLIC;

DO $$
DECLARE
    r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'rocket_runner', 's2_authorizer', 's2_executor', 's2_gate', 's2_verifier'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION "core_purge_all_expired_conversation_text"(VARCHAR) FROM %I', r);
            EXECUTE format('REVOKE ALL ON FUNCTION "core_purge_expired_conversation_text"(VARCHAR, VARCHAR, INTEGER) FROM %I', r);
        END IF;
    END LOOP;
END $$;
