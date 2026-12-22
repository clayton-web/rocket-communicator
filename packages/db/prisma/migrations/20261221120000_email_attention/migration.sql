-- Email Intelligence attention state (EI-003, Dec 21, 2026). Additive.
-- One row per organization + communication event. No message body, excerpt, or
-- attachment bytes. Does not alter existing Gmail tables.
-- Local and CI Postgres only. Do not apply to a hosted database without separate approval.

CREATE TABLE "email_attention" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "communication_event_id" VARCHAR(64) NOT NULL,
    "communication_account_id" VARCHAR(64),
    "provider_thread_id" VARCHAR(256) NOT NULL,
    "category" VARCHAR(32) NOT NULL,
    "attention_level" VARCHAR(16) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "later_until" TIMESTAMPTZ(3),
    "first_shown_at" TIMESTAMPTZ(3),
    "last_shown_at" TIMESTAMPTZ(3),
    "recognized_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_attention_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_attention_category_check" CHECK (
        "category" IN ('clients', 'tenants', 'vendors', 'office_industry')
    ),
    CONSTRAINT "email_attention_level_check" CHECK (
        "attention_level" IN ('urgent', 'relevant', 'other')
    ),
    CONSTRAINT "email_attention_state_check" CHECK (
        "state" IN ('open', 'keep', 'later', 'dismiss')
    )
);

CREATE UNIQUE INDEX "email_attention_organization_id_communication_event_id_key"
    ON "email_attention"("organization_id", "communication_event_id");
CREATE INDEX "email_attention_organization_id_provider_thread_id_idx"
    ON "email_attention"("organization_id", "provider_thread_id");
CREATE INDEX "email_attention_organization_id_state_later_until_idx"
    ON "email_attention"("organization_id", "state", "later_until");

ALTER TABLE "email_attention" ENABLE ROW LEVEL SECURITY;
