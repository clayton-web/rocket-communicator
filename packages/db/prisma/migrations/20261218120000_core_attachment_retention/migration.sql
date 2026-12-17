-- Core attachment retention and removal (owner-locked unified architecture, Dec 15, 2026).
-- Additive. Adds one column and two functions; schedules nothing and calls nothing.
--
-- object_removed_at: set once the stored object is gone from private storage. Retention is
-- two-phase because Postgres cannot delete storage objects: phase 1 (this function) marks
-- expired rows purged_at, which ends all access; phase 2 (the web app) removes the objects
-- and sets object_removed_at.
--
-- An attachment follows the retention of the request it belongs to: expired when that
-- request was created more than 90 days (2160 hours) ago and neither it nor a direct
-- context source of it (core_execution.context_refs.conversationRequestIds, the F4 copied
-- context rule) is on an active core_retention_hold. An upload never sent with a request
-- expires 24 hours after upload.
--
-- Serialization: the same per-organization advisory lock as the conversation purge and
-- holds (core_retention:<org>), so a hold placed before this call is seen by it.
-- SECURITY INVOKER; EXECUTE revoked from PUBLIC and every restricted or client role.
-- Each call writes one append-only core_audit_event row.
--
-- Local and CI Postgres only. Do not apply to a hosted database without separate approval.

ALTER TABLE "core_attachment" ADD COLUMN "object_removed_at" TIMESTAMPTZ(3);

CREATE INDEX "core_attachment_object_pending_idx"
    ON "core_attachment" ("organization_id")
    WHERE "object_removed_at" IS NULL AND ("purged_at" IS NOT NULL OR "removed_at" IS NOT NULL);

CREATE FUNCTION "core_mark_expired_attachments"(
    p_organization_id VARCHAR,
    p_actor VARCHAR,
    p_limit INTEGER DEFAULT 500
) RETURNS TABLE (
    "audit_event_id" VARCHAR,
    "attachments_purged" INTEGER,
    "run_at" TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_event VARCHAR := 'ca_attpurge_' || replace(gen_random_uuid()::text, '-', '');
    v_at TIMESTAMPTZ;
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 500);
    v_count INTEGER;
BEGIN
    IF p_actor IS NULL OR length(btrim(p_actor)) = 0 OR length(p_actor) > 64 THEN
        RAISE EXCEPTION 'An attachment purge needs an actor of 1 to 64 characters.' USING ERRCODE = '22023';
    END IF;
    IF p_organization_id IS NULL THEN
        RAISE EXCEPTION 'An attachment purge needs an organization.' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('core_retention:' || p_organization_id, 0));
    v_at := date_trunc('milliseconds', clock_timestamp());

    WITH candidates AS (
        SELECT a."id"
        FROM "core_attachment" AS a
        WHERE a."organization_id" = p_organization_id
          AND a."purged_at" IS NULL
          AND a."removed_at" IS NULL
          AND (
              (a."request_id" IS NULL AND a."created_at" < v_at - interval '24 hours')
              OR (
                  a."request_id" IS NOT NULL
                  AND EXISTS (
                      SELECT 1 FROM "core_request" AS r
                      WHERE r."id" = a."request_id"
                        AND r."organization_id" = a."organization_id"
                        AND r."created_at" < v_at - interval '2160 hours'
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM "core_retention_hold" AS h
                      WHERE h."organization_id" = a."organization_id"
                        AND h."released_at" IS NULL
                        AND (
                            h."request_id" = a."request_id"
                            OR h."request_id" IN (
                                SELECT jsonb_array_elements_text(e."context_refs" -> 'conversationRequestIds')
                                FROM "core_execution" AS e
                                WHERE e."organization_id" = a."organization_id"
                                  AND e."request_id" = a."request_id"
                                  AND jsonb_typeof(e."context_refs" -> 'conversationRequestIds') = 'array'
                            )
                        )
                  )
              )
          )
        ORDER BY a."created_at"
        LIMIT v_limit
        FOR UPDATE OF a
    )
    UPDATE "core_attachment" AS t
    SET "purged_at" = v_at
    FROM candidates AS c
    WHERE t."id" = c."id";
    GET DIAGNOSTICS v_count = ROW_COUNT;

    INSERT INTO "core_audit_event" (
        "id", "organization_id", "actor_kind", "action", "outcome", "note", "recorded_at"
    ) VALUES (
        v_event, p_organization_id, 'operator', 'attachments_purged', 'recorded',
        json_build_object('by', p_actor, 'attachmentsPurged', v_count, 'retentionDays', 90,
                          'unsentHours', 24)::text,
        v_at
    );
    RETURN QUERY SELECT v_event, v_count, v_at;
END
$$;

-- Records that a purged or deleted attachment's stored object is gone. Idempotent.
CREATE FUNCTION "core_mark_attachment_object_removed"(
    p_organization_id VARCHAR,
    p_attachment_id VARCHAR
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE "core_attachment"
    SET "object_removed_at" = date_trunc('milliseconds', clock_timestamp())
    WHERE "organization_id" = p_organization_id
      AND "id" = p_attachment_id
      AND "object_removed_at" IS NULL
      AND ("purged_at" IS NOT NULL OR "removed_at" IS NOT NULL);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count = 1;
END
$$;

REVOKE ALL ON FUNCTION "core_mark_expired_attachments"(VARCHAR, VARCHAR, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION "core_mark_attachment_object_removed"(VARCHAR, VARCHAR) FROM PUBLIC;

DO $$
DECLARE
    r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'rocket_runner',
                             's2_authorizer', 's2_executor', 's2_gate', 's2_verifier']
    LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION "core_mark_expired_attachments"(VARCHAR, VARCHAR, INTEGER) FROM %I', r);
            EXECUTE format('REVOKE ALL ON FUNCTION "core_mark_attachment_object_removed"(VARCHAR, VARCHAR) FROM %I', r);
        END IF;
    END LOOP;
END $$;
