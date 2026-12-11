-- Execution-host claim queue. Additive. Local and CI Postgres only.
-- Does not alter communicator tables. Do not apply this migration to a
-- hosted database without a separate production-activation approval.

CREATE TABLE "execution_task_queue" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "task_id" VARCHAR(64) NOT NULL,
    "capability_id" VARCHAR(128) NOT NULL,
    "provider" VARCHAR(64),
    "model_id" VARCHAR(128),
    "turns" JSONB NOT NULL,
    "baseline" JSONB,
    "operation_key" VARCHAR(64),
    "payload_digest" VARCHAR(64),
    "scenario" VARCHAR(64),
    "status" VARCHAR(32) NOT NULL,
    "lease_owner" VARCHAR(64),
    "lease_expires_at" TIMESTAMPTZ(3),
    "control" VARCHAR(32),
    "redirect_status" INTEGER,
    "redirect_method" VARCHAR(16),
    "redirect_url" VARCHAR(512),
    "redirect_digest" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "execution_task_queue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "execution_task_queue_org_task_idx"
    ON "execution_task_queue" ("organization_id", "task_id");

CREATE INDEX "execution_task_queue_claim_idx"
    ON "execution_task_queue" ("organization_id", "status", "lease_expires_at");
