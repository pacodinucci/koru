-- Additive inbox only. No changes to existing users, accounts or payments.
CREATE TABLE "WhatsappWebhookDelivery" (
  "id" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WhatsappWebhookDelivery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WhatsappWebhookDelivery_id_check" CHECK ("id" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "WhatsappWebhookDelivery_payload_check" CHECK (jsonb_typeof("payload") = 'object')
);

CREATE TABLE "WhatsappInboxEvent" (
  "id" TEXT NOT NULL,
  "eventKey" CHAR(64) NOT NULL,
  "deliveryId" CHAR(64) NOT NULL,
  "businessAccountId" VARCHAR(256) NOT NULL,
  "phoneNumberId" VARCHAR(256) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "externalId" VARCHAR(256),
  "entryIndex" INTEGER NOT NULL,
  "changeIndex" INTEGER NOT NULL,
  "itemIndex" INTEGER,
  "state" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WhatsappInboxEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WhatsappInboxEvent_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "WhatsappWebhookDelivery"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "WhatsappInboxEvent_eventKey_check" CHECK ("eventKey" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "WhatsappInboxEvent_scope_check" CHECK (length(trim("businessAccountId")) > 0 AND length(trim("phoneNumberId")) > 0),
  CONSTRAINT "WhatsappInboxEvent_kind_check" CHECK ("kind" IN ('message', 'status', 'other')),
  CONSTRAINT "WhatsappInboxEvent_state_check" CHECK ("state" IN ('PENDING', 'PROCESSED', 'FAILED')),
  CONSTRAINT "WhatsappInboxEvent_locator_check" CHECK (
    "entryIndex" >= 0 AND "changeIndex" >= 0
    AND (("kind" = 'other' AND "itemIndex" IS NULL AND "externalId" IS NULL)
      OR ("kind" IN ('message', 'status') AND "itemIndex" IS NOT NULL AND "itemIndex" >= 0
        AND "externalId" IS NOT NULL AND length(trim("externalId")) > 0))
  )
);

CREATE UNIQUE INDEX "WhatsappInboxEvent_eventKey_key" ON "WhatsappInboxEvent"("eventKey");
CREATE INDEX "WhatsappInboxEvent_state_createdAt_idx" ON "WhatsappInboxEvent"("state", "createdAt");
CREATE INDEX "WhatsappInboxEvent_businessAccountId_phoneNumberId_externalId_idx" ON "WhatsappInboxEvent"("businessAccountId", "phoneNumberId", "externalId");
