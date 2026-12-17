-- Core attachments (Director parallel direction pt23u item 2, Dec 15, 2026). Additive.
-- One row describes one privately stored photo or document in a Core conversation:
-- an owner upload, or a file an assistant or delegated bot returned (origin). Bytes
-- live in private object storage under storage_key; this table never holds bytes.
--
-- Old application builds never read this table, so rolling the web or worker back
-- leaves it unused and harmless. Local and CI Postgres only. Do not apply this
-- migration to a hosted database without a separate owner approval.
--
-- D006 / D166 deny-by-default. No permissive policy. rocket_runner gets nothing:
-- worker access to attachment bytes is a later, separately approved slice.

CREATE TABLE "core_attachment" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "actor_id" VARCHAR(64) NOT NULL,
    "request_id" VARCHAR(64),
    "origin" VARCHAR(32) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "content_type" VARCHAR(64) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "file_name" VARCHAR(200) NOT NULL,
    "storage_key" VARCHAR(256) NOT NULL,
    "derived_from_id" VARCHAR(64),
    "producer" VARCHAR(128),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attached_at" TIMESTAMPTZ(3),
    "removed_at" TIMESTAMPTZ(3),
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "core_attachment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_attachment_storage_key_key" UNIQUE ("storage_key"),
    CONSTRAINT "core_attachment_origin_check" CHECK ("origin" IN ('owner_upload', 'assistant_result')),
    CONSTRAINT "core_attachment_kind_check" CHECK ("kind" IN ('image', 'document')),
    CONSTRAINT "core_attachment_content_type_check" CHECK (
        "content_type" IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')
    ),
    CONSTRAINT "core_attachment_byte_size_check" CHECK ("byte_size" > 0),
    CONSTRAINT "core_attachment_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "core_attachment_attached_check" CHECK (("request_id" IS NULL) = ("attached_at" IS NULL))
);

CREATE INDEX "core_attachment_org_actor_request_idx"
    ON "core_attachment" ("organization_id", "actor_id", "request_id", "created_at" DESC);
CREATE INDEX "core_attachment_org_created_at_idx"
    ON "core_attachment" ("organization_id", "created_at");

ALTER TABLE "core_attachment" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "core_attachment" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "core_attachment" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "core_attachment" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
