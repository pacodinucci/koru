-- Additive processing metadata; existing inbox state defaults and indexes remain.
ALTER TABLE "WhatsappInboxEvent"
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "leaseToken" VARCHAR(36),
  ADD COLUMN "leaseUntil" TIMESTAMPTZ(3),
  ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(3),
  ADD COLUMN "replyText" VARCHAR(4096),
  ADD COLUMN "outboundId" VARCHAR(256),
  ADD COLUMN "errorCode" VARCHAR(32);

CREATE INDEX "WhatsappInboxEvent_state_nextAttemptAt_idx" ON "WhatsappInboxEvent"("state", "nextAttemptAt");
CREATE INDEX "WhatsappInboxEvent_state_leaseUntil_idx" ON "WhatsappInboxEvent"("state", "leaseUntil");
