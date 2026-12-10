-- ---------------------------------------------------------------------------
-- S2 durable action history. Additive. Local and CI Postgres only.
-- This migration creates the chain table. It does not alter core_request,
-- core_execution, core_audit_event, or core_approval. Application code still
-- writes the first three. core_approval stays the mutable agent-1 approval.
-- No foreign keys.
--
-- Cluster roles: s2_authorizer, s2_executor, s2_gate, s2_verifier.
-- They are NOLOGIN and have no password. Creating them is cluster-wide.
-- Do not apply this migration to a hosted database without Tier 3.
--
-- The table owner can DISABLE TRIGGER and still has UPDATE, DELETE, and
-- TRUNCATE. Those three privileges are revoked from PUBLIC and from the
-- s2_* roles. A superuser is not the only principal who can disable the trigger.
-- ---------------------------------------------------------------------------

CREATE TABLE "core_action_event" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "execution_id" VARCHAR(64),
    "action_id" VARCHAR(64) NOT NULL,
    "nonce_sha256" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "actor_role" VARCHAR(32) NOT NULL,
    "seq" INTEGER NOT NULL,
    "prev_hash" VARCHAR(64) NOT NULL,
    "row_hash" VARCHAR(64) NOT NULL,
    "digest" VARCHAR(64),
    "body_sha256" VARCHAR(64),
    "cookie_sha256" VARCHAR(64),
    "content_type" VARCHAR(128),
    "method" VARCHAR(16),
    "signer_key_id" VARCHAR(128),
    "signer_spki" VARCHAR(512),
    "signature" VARCHAR(512),
    "approval_payload" VARCHAR(2000),
    "decision" VARCHAR(64),
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "core_action_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_action_event_kind_check" CHECK (
        "kind" IN (
            'action_prepared',
            'approval',
            'ticket_issued',
            'ticket_consumed',
            'gate_dispatch',
            'verification',
            'security_stop'
        )
    ),
    CONSTRAINT "core_action_event_actor_role_check" CHECK (
        "actor_role" IN ('authorizer', 'executor', 'gate', 'verifier')
    ),
    CONSTRAINT "core_action_event_role_kind_check" CHECK (
        ("actor_role" = 'authorizer' AND "kind" IN ('action_prepared', 'approval', 'ticket_issued'))
        OR ("actor_role" = 'executor' AND "kind" = 'action_prepared')
        OR ("actor_role" = 'gate' AND "kind" IN ('ticket_consumed', 'gate_dispatch'))
        OR ("actor_role" = 'verifier' AND "kind" IN ('verification', 'security_stop'))
    ),
    CONSTRAINT "core_action_event_seq_check" CHECK ("seq" >= 0),
    CONSTRAINT "core_action_event_nonce_hex_check" CHECK ("nonce_sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "core_action_event_prev_hex_check" CHECK ("prev_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "core_action_event_row_hex_check" CHECK ("row_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "core_action_event_digest_hex_check" CHECK (
        "digest" IS NULL OR "digest" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "core_action_event_body_hex_check" CHECK (
        "body_sha256" IS NULL OR "body_sha256" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "core_action_event_cookie_hex_check" CHECK (
        "cookie_sha256" IS NULL OR "cookie_sha256" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "core_action_event_method_check" CHECK (
        "method" IS NULL
        OR "method" IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS')
    ),
    CONSTRAINT "core_action_event_approval_check" CHECK (
        "kind" <> 'approval'
        OR (
            "signer_key_id" IS NOT NULL
            AND "signature" IS NOT NULL
            AND "digest" IS NOT NULL
            AND "signer_spki" IS NOT NULL
            AND "approval_payload" IS NOT NULL
        )
    ),
    CONSTRAINT "core_action_event_no_key_material_check" CHECK (
        ("signer_key_id" IS NULL OR (
            "signer_key_id" NOT LIKE '%PRIVATE%' AND "signer_key_id" NOT LIKE '%BEGIN %'
        ))
        AND ("signature" IS NULL OR (
            "signature" NOT LIKE '%PRIVATE%' AND "signature" NOT LIKE '%BEGIN %'
        ))
        AND ("signer_spki" IS NULL OR (
            "signer_spki" NOT LIKE '%PRIVATE%' AND "signer_spki" NOT LIKE '%BEGIN %'
        ))
        AND ("approval_payload" IS NULL OR "approval_payload" NOT LIKE '%PRIVATE KEY%')
        AND ("decision" IS NULL OR "decision" NOT LIKE '%|%')
        AND ("content_type" IS NULL OR "content_type" NOT LIKE '%|%')
    )
);

-- Idempotent insert of one event. The nonce column stores a hash, never the raw nonce.
CREATE UNIQUE INDEX "core_action_event_idempotency_key"
    ON "core_action_event" ("organization_id", "action_id", "nonce_sha256", "kind");

-- One link per action. The trigger assigns seq under an advisory lock.
CREATE UNIQUE INDEX "core_action_event_chain_key"
    ON "core_action_event" ("organization_id", "action_id", "seq");

-- One consumption per action. A second ticket_consumed row fails even when its nonce differs.
CREATE UNIQUE INDEX "core_action_event_one_consumption"
    ON "core_action_event" ("organization_id", "action_id")
    WHERE "kind" = 'ticket_consumed';

-- Verification reads the authorizer's issued row by action and kind.
CREATE INDEX "core_action_event_org_action_kind_idx"
    ON "core_action_event" ("organization_id", "action_id", "kind");

-- Link hash is sha256 of length-prefixed fields (byte length, then ':', then the bytes).
-- NULL is an empty string. Order matches s2EventRowHash in s2-history.ts:
-- organization_id, request_id, execution_id, action_id, nonce_sha256, kind, actor_role,
-- seq, prev_hash, digest, body_sha256, cookie_sha256, content_type, method,
-- signer_key_id, signature, approval_payload, signer_spki, decision.
-- The trigger overwrites seq, prev_hash, and row_hash.
CREATE FUNCTION "core_action_event_chain"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    prior text;
    material text;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(NEW.organization_id), hashtext(NEW.action_id));
    SELECT "row_hash" INTO prior
    FROM "core_action_event"
    WHERE "organization_id" = NEW.organization_id
      AND "action_id" = NEW.action_id
    ORDER BY "seq" DESC
    LIMIT 1;
    NEW.seq := COALESCE((
        SELECT MAX("seq") + 1
        FROM "core_action_event"
        WHERE "organization_id" = NEW.organization_id
          AND "action_id" = NEW.action_id
    ), 0);
    NEW.prev_hash := COALESCE(prior, repeat('0', 64));
    material := concat(
        octet_length(convert_to(NEW.organization_id, 'UTF8'))::text, ':', NEW.organization_id,
        octet_length(convert_to(NEW.request_id, 'UTF8'))::text, ':', NEW.request_id,
        octet_length(convert_to(COALESCE(NEW.execution_id, ''), 'UTF8'))::text, ':', COALESCE(NEW.execution_id, ''),
        octet_length(convert_to(NEW.action_id, 'UTF8'))::text, ':', NEW.action_id,
        octet_length(convert_to(NEW.nonce_sha256, 'UTF8'))::text, ':', NEW.nonce_sha256,
        octet_length(convert_to(NEW.kind, 'UTF8'))::text, ':', NEW.kind,
        octet_length(convert_to(NEW.actor_role, 'UTF8'))::text, ':', NEW.actor_role,
        octet_length(convert_to(NEW.seq::text, 'UTF8'))::text, ':', NEW.seq::text,
        octet_length(convert_to(NEW.prev_hash, 'UTF8'))::text, ':', NEW.prev_hash,
        octet_length(convert_to(COALESCE(NEW.digest, ''), 'UTF8'))::text, ':', COALESCE(NEW.digest, ''),
        octet_length(convert_to(COALESCE(NEW.body_sha256, ''), 'UTF8'))::text, ':', COALESCE(NEW.body_sha256, ''),
        octet_length(convert_to(COALESCE(NEW.cookie_sha256, ''), 'UTF8'))::text, ':', COALESCE(NEW.cookie_sha256, ''),
        octet_length(convert_to(COALESCE(NEW.content_type, ''), 'UTF8'))::text, ':', COALESCE(NEW.content_type, ''),
        octet_length(convert_to(COALESCE(NEW.method, ''), 'UTF8'))::text, ':', COALESCE(NEW.method, ''),
        octet_length(convert_to(COALESCE(NEW.signer_key_id, ''), 'UTF8'))::text, ':', COALESCE(NEW.signer_key_id, ''),
        octet_length(convert_to(COALESCE(NEW.signature, ''), 'UTF8'))::text, ':', COALESCE(NEW.signature, ''),
        octet_length(convert_to(COALESCE(NEW.approval_payload, ''), 'UTF8'))::text, ':', COALESCE(NEW.approval_payload, ''),
        octet_length(convert_to(COALESCE(NEW.signer_spki, ''), 'UTF8'))::text, ':', COALESCE(NEW.signer_spki, ''),
        octet_length(convert_to(COALESCE(NEW.decision, ''), 'UTF8'))::text, ':', COALESCE(NEW.decision, '')
    );
    NEW.row_hash := encode(pg_catalog.sha256(convert_to(material, 'UTF8')), 'hex');
    RETURN NEW;
END;
$$;

CREATE TRIGGER "core_action_event_chain_trg"
    BEFORE INSERT ON "core_action_event"
    FOR EACH ROW
    EXECUTE FUNCTION "core_action_event_chain"();

CREATE FUNCTION "core_action_event_forbid_mutation"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'core_action_event is append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "core_action_event_no_update"
    BEFORE UPDATE OR DELETE ON "core_action_event"
    FOR EACH ROW
    EXECUTE FUNCTION "core_action_event_forbid_mutation"();

CREATE TRIGGER "core_action_event_no_truncate"
    BEFORE TRUNCATE ON "core_action_event"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "core_action_event_forbid_mutation"();

REVOKE ALL ON FUNCTION "core_action_event_chain"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "core_action_event_forbid_mutation"() FROM PUBLIC;

-- Least privilege. These roles do not log in and have no password.
-- The executor can prepare a digest and cannot insert an approval.
-- Deny-by-default RLS: a role inserts only the kinds named in its policy.
-- The table owner bypasses RLS. The CHECK on actor_role still applies to the owner.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        CREATE ROLE s2_authorizer NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_executor') THEN
        CREATE ROLE s2_executor NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_gate') THEN
        CREATE ROLE s2_gate NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_verifier') THEN
        CREATE ROLE s2_verifier NOLOGIN NOINHERIT;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO s2_authorizer, s2_executor, s2_gate, s2_verifier;
GRANT INSERT ON TABLE "core_action_event" TO s2_authorizer, s2_executor, s2_gate, s2_verifier;
GRANT SELECT ON TABLE "core_action_event" TO s2_authorizer, s2_gate, s2_verifier;
GRANT EXECUTE ON FUNCTION "core_action_event_chain"() TO s2_authorizer, s2_executor, s2_gate, s2_verifier;
GRANT EXECUTE ON FUNCTION "core_action_event_forbid_mutation"() TO s2_authorizer, s2_executor, s2_gate, s2_verifier;
GRANT s2_authorizer, s2_executor, s2_gate, s2_verifier TO CURRENT_USER;

-- Runtime writers are the s2_* roles and PUBLIC. The table owner is not covered:
-- an owner can still update the table and disable the append-only trigger.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "core_action_event" FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "core_action_event" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;

ALTER TABLE "core_action_event" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "core_action_event_authorizer_insert" ON "core_action_event"
    FOR INSERT TO s2_authorizer
    WITH CHECK ("kind" IN ('action_prepared', 'approval', 'ticket_issued'));

CREATE POLICY "core_action_event_authorizer_select" ON "core_action_event"
    FOR SELECT TO s2_authorizer
    USING (true);

CREATE POLICY "core_action_event_executor_insert" ON "core_action_event"
    FOR INSERT TO s2_executor
    WITH CHECK ("kind" = 'action_prepared');

CREATE POLICY "core_action_event_gate_insert" ON "core_action_event"
    FOR INSERT TO s2_gate
    WITH CHECK ("kind" IN ('ticket_consumed', 'gate_dispatch'));

CREATE POLICY "core_action_event_gate_select" ON "core_action_event"
    FOR SELECT TO s2_gate
    USING ("kind" IN ('action_prepared', 'ticket_issued', 'ticket_consumed', 'gate_dispatch'));

CREATE POLICY "core_action_event_verifier_insert" ON "core_action_event"
    FOR INSERT TO s2_verifier
    WITH CHECK ("kind" IN ('verification', 'security_stop'));

CREATE POLICY "core_action_event_verifier_select" ON "core_action_event"
    FOR SELECT TO s2_verifier
    USING (true);
