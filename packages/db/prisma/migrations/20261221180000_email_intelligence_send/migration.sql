-- Email Intelligence send attempts (EI PR 3, Dec 21, 2026). Additive.
-- Durable idempotency and ambiguous-send state for Owner-initiated replies and forwards.
-- No message body, excerpt, or attachment bytes. Does not alter existing Gmail tables.
-- Local and CI Postgres only. Do not apply to a hosted database without separate approval.

CREATE TABLE "email_intelligence_send" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "communication_event_id" VARCHAR(64) NOT NULL,
    "communication_account_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_fingerprint" VARCHAR(128) NOT NULL,
    "provider_message_id" VARCHAR(128),
    "provider_thread_id" VARCHAR(256),
    "failure_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_intelligence_send_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_intelligence_send_kind_check" CHECK (
        "kind" IN ('reply', 'forward', 'invoice_forward')
    ),
    CONSTRAINT "email_intelligence_send_status_check" CHECK (
        "status" IN ('pending', 'accepted', 'failed', 'ambiguous')
    )
);

CREATE UNIQUE INDEX "email_intelligence_send_organization_id_idempotency_key_key"
    ON "email_intelligence_send"("organization_id", "idempotency_key");
CREATE INDEX "email_intelligence_send_organization_id_communication_event_id_idx"
    ON "email_intelligence_send"("organization_id", "communication_event_id");

ALTER TABLE "email_intelligence_send" ENABLE ROW LEVEL SECURITY;
