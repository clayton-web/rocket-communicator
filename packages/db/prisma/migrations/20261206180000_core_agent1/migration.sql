-- ---------------------------------------------------------------------------
-- WP-AGENT-1 S1 Core additions. Additive. Core tables only. No foreign keys.
-- Applied only to disposable local databases. No communicator table is changed.
-- DROP CONSTRAINT below replaces a CHECK on a Core table. It drops no table
-- and no column, and it rewrites no data.
-- ---------------------------------------------------------------------------

ALTER TABLE "core_request" DROP CONSTRAINT "core_request_status_check";
ALTER TABLE "core_request" ADD CONSTRAINT "core_request_status_check" CHECK (
    "status" IN (
        'pending',
        'running',
        'awaiting_approval',
        'completed',
        'failed',
        'cancelled',
        'outcome_uncertain'
    )
);

ALTER TABLE "core_execution" DROP CONSTRAINT "core_execution_status_check";
ALTER TABLE "core_execution" ADD CONSTRAINT "core_execution_status_check" CHECK (
    "status" IN (
        'pending',
        'running',
        'awaiting_approval',
        'completed',
        'failed',
        'cancelled',
        'outcome_uncertain'
    )
);

ALTER TABLE "core_execution" DROP CONSTRAINT "core_execution_method_check";
ALTER TABLE "core_execution" ADD CONSTRAINT "core_execution_method_check" CHECK (
    "method" IN ('browser-deterministic', 'browser-ai')
);

ALTER TABLE "core_execution" ADD COLUMN "model_provider" VARCHAR(64);
ALTER TABLE "core_execution" ADD COLUMN "model_id" VARCHAR(128);
ALTER TABLE "core_execution" ADD COLUMN "context_digest" VARCHAR(64);
ALTER TABLE "core_execution" ADD COLUMN "context_refs" JSONB;
ALTER TABLE "core_execution" ADD COLUMN "continuation_owner" VARCHAR(64);

ALTER TABLE "core_usage_record" ADD COLUMN "commitment_state" VARCHAR(16);
ALTER TABLE "core_usage_record" ADD CONSTRAINT "core_usage_record_commitment_state_check" CHECK (
    "commitment_state" IS NULL
    OR "commitment_state" IN ('outstanding', 'settled', 'released', 'uncertain')
);
ALTER TABLE "core_usage_record" ADD COLUMN "call_sequence" INTEGER;
ALTER TABLE "core_usage_record" ADD COLUMN "call_class" VARCHAR(32);
CREATE UNIQUE INDEX "core_usage_record_execution_call_seq_key"
    ON "core_usage_record" ("execution_id", "call_sequence");
CREATE INDEX "core_usage_record_recorded_at_idx" ON "core_usage_record" ("recorded_at");

CREATE TABLE "core_approval" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "execution_id" VARCHAR(64) NOT NULL,
    "step_index" INTEGER NOT NULL,
    "actor_id" VARCHAR(64) NOT NULL,
    "action_hash" VARCHAR(64) NOT NULL,
    "permissions_hash" VARCHAR(64) NOT NULL,
    "action_type" VARCHAR(32) NOT NULL,
    "target_origin" VARCHAR(256) NOT NULL,
    "target_path" VARCHAR(512) NOT NULL,
    "selector" VARCHAR(256),
    "element_identity" VARCHAR(256),
    "accessible_name" VARCHAR(256),
    "form_action" VARCHAR(256),
    "form_method" VARCHAR(16),
    "payload_hash" VARCHAR(64) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "decision" VARCHAR(16) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "core_approval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_approval_decision_check" CHECK (
        "decision" IN ('pending', 'approved', 'rejected', 'expired', 'invalidated')
    ),
    CONSTRAINT "core_approval_summary_len_check" CHECK (char_length("summary") <= 500)
);

CREATE INDEX "core_approval_org_request_idx" ON "core_approval" ("organization_id", "request_id");
