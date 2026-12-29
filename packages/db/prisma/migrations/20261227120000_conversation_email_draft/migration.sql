-- Reuse the existing owner-send ledger with an explicit conversation source.
ALTER TABLE "email_intelligence_send"
  ALTER COLUMN "communication_event_id" DROP NOT NULL,
  ADD COLUMN "conversation_request_id" VARCHAR(64),
  DROP CONSTRAINT "email_intelligence_send_kind_check",
  DROP CONSTRAINT "email_intelligence_send_status_check",
  ADD CONSTRAINT "email_intelligence_send_kind_check" CHECK (
    (kind IN ('reply', 'forward', 'invoice_forward') AND communication_event_id IS NOT NULL AND conversation_request_id IS NULL)
    OR (kind = 'conversation' AND conversation_request_id IS NOT NULL AND communication_event_id IS NULL)
  ),
  ADD CONSTRAINT "email_intelligence_send_status_check" CHECK (
    status IN ('pending', 'accepted', 'failed', 'ambiguous', 'discarded')
    AND (status <> 'discarded' OR kind = 'conversation')
  );

CREATE UNIQUE INDEX "email_intelligence_send_org_conversation_key"
  ON "email_intelligence_send"("organization_id", "conversation_request_id");
