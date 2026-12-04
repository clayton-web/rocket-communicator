-- ---------------------------------------------------------------------------
-- WP-RC-A′ Core tables (ADR-020 AM-2). Additive. No existing table is changed.
-- ---------------------------------------------------------------------------
--
-- Four new tables in the existing PostgreSQL schema. No foreign keys, no joins to
-- communicator tables, and no Prisma multiSchema. The core_ prefix is a name for
-- logical ownership. It is not security isolation, access control, or a data boundary.
-- Identifiers of business records, when a later package stores them, stay plain strings.
-- This migration is applied only to disposable local databases by this work package.

CREATE TABLE "core_request" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "actor_id" VARCHAR(64) NOT NULL,
    "source" VARCHAR(64) NOT NULL,
    "derived_description" VARCHAR(2000) NOT NULL,
    "workflow_id" VARCHAR(128) NOT NULL,
    "workflow_version" VARCHAR(32) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "parent_id" VARCHAR(64),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "core_request_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_request_status_check" CHECK (
        "status" IN ('pending', 'running', 'completed', 'failed', 'cancelled', 'outcome_uncertain')
    )
);

CREATE UNIQUE INDEX "core_request_org_idempotency_key" ON "core_request"("organization_id", "idempotency_key");
CREATE INDEX "core_request_org_created_at_idx" ON "core_request"("organization_id", "created_at" DESC);

CREATE TABLE "core_execution" (
    "id" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "method" VARCHAR(64) NOT NULL,
    "engine" VARCHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "is_retry" BOOLEAN NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "outcome_kind" VARCHAR(64),
    "verification_reference" VARCHAR(128),
    "error_class" VARCHAR(64),
    "step_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "core_execution_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_execution_status_check" CHECK (
        "status" IN ('pending', 'running', 'completed', 'failed', 'cancelled', 'outcome_uncertain')
    ),
    CONSTRAINT "core_execution_method_check" CHECK ("method" = 'browser-deterministic')
);

CREATE INDEX "core_execution_org_request_idx" ON "core_execution"("organization_id", "request_id");
CREATE INDEX "core_execution_org_started_at_idx" ON "core_execution"("organization_id", "started_at");

CREATE TABLE "core_usage_record" (
    "id" VARCHAR(64) NOT NULL,
    "execution_id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(64) NOT NULL,
    "quantity" DOUBLE PRECISION,
    "unit" VARCHAR(32) NOT NULL,
    "cost_amount" DOUBLE PRECISION,
    "currency" VARCHAR(8),
    "pricing_version" VARCHAR(64),
    "measurement_class" VARCHAR(32) NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "core_usage_record_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_usage_record_class_check" CHECK (
        "measurement_class" IN ('provider_reported', 'calculated', 'estimated', 'unavailable')
    )
);

CREATE INDEX "core_usage_record_org_execution_idx" ON "core_usage_record"("organization_id", "execution_id");

CREATE TABLE "core_audit_event" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "actor_kind" VARCHAR(32) NOT NULL,
    "owner_id" VARCHAR(64),
    "action" VARCHAR(64) NOT NULL,
    "outcome" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64),
    "execution_id" VARCHAR(64),
    "correlation_id" VARCHAR(64),
    "note" VARCHAR(2000) NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "core_audit_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_audit_event_note_len_check" CHECK (char_length("note") <= 2000)
);

CREATE INDEX "core_audit_event_org_recorded_at_idx" ON "core_audit_event"("organization_id", "recorded_at");
