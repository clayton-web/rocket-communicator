-- OL-002 conversational learning knowledge (Owner authorization Dec 21, 2026).
-- Additive. One row is one derived professional instruction or proposal.
-- Raw conversation bodies, client names, credentials and financial records
-- are not stored. Old application builds never read this table.
-- Local and CI Postgres only. Do not apply this migration to a hosted
-- database without a separate owner approval. Production learning stays off.
--
-- D006 / D166 deny-by-default. No permissive policy. rocket_runner gets nothing.

CREATE TABLE "core_knowledge_entry" (
    "id" VARCHAR(64) NOT NULL,
    "organization_id" VARCHAR(64) NOT NULL,
    "owner_id" VARCHAR(64) NOT NULL,
    "collection" VARCHAR(32) NOT NULL,
    "user_scope" VARCHAR(16) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "authorization" VARCHAR(32) NOT NULL,
    "body" VARCHAR(400) NOT NULL,
    "keywords" VARCHAR(200) NOT NULL,
    "topic" VARCHAR(64) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "source_request_id" VARCHAR(64) NOT NULL,
    "proposal_id" VARCHAR(64),
    "supersedes_id" VARCHAR(64),
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "retracted_at" TIMESTAMPTZ(3),

    CONSTRAINT "core_knowledge_entry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "core_knowledge_entry_collection_check" CHECK (
        "collection" IN ('rental-services', 'documents', 'administration')
    ),
    CONSTRAINT "core_knowledge_entry_scope_check" CHECK (
        "user_scope" IN ('professional', 'user')
    ),
    CONSTRAINT "core_knowledge_entry_kind_check" CHECK (
        "kind" IN ('standing_instruction', 'confirmed_inference', 'proposal')
    ),
    CONSTRAINT "core_knowledge_entry_status_check" CHECK (
        "status" IN ('active', 'proposed', 'rejected', 'superseded', 'retracted')
    ),
    CONSTRAINT "core_knowledge_entry_authorization_check" CHECK (
        "authorization" IN ('explicit_standing', 'owner_confirmed', 'unconfirmed')
    ),
    CONSTRAINT "core_knowledge_entry_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "core_knowledge_entry_body_check" CHECK (char_length("body") > 0)
);

CREATE INDEX "core_knowledge_entry_org_owner_status_idx"
    ON "core_knowledge_entry" ("organization_id", "owner_id", "status");
CREATE INDEX "core_knowledge_entry_org_owner_fp_idx"
    ON "core_knowledge_entry" ("organization_id", "owner_id", "fingerprint");
CREATE INDEX "core_knowledge_entry_org_owner_proposal_idx"
    ON "core_knowledge_entry" ("organization_id", "owner_id", "proposal_id");
CREATE INDEX "core_knowledge_entry_org_source_idx"
    ON "core_knowledge_entry" ("organization_id", "source_request_id");

ALTER TABLE "core_knowledge_entry" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "core_knowledge_entry" FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rocket_runner') THEN
        REVOKE ALL ON TABLE "core_knowledge_entry" FROM rocket_runner;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 's2_authorizer') THEN
        REVOKE ALL ON TABLE "core_knowledge_entry" FROM s2_authorizer, s2_executor, s2_gate, s2_verifier;
    END IF;
END $$;
