-- v1.2: Account Managers, per-user notifications, the outbound message log
-- and Teams settings. Re-runnable, like the migrations before it.
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "userId" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "projectId" INTEGER;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "link" TEXT;
CREATE INDEX IF NOT EXISTS "Notification_userId_idx" ON "Notification"("userId");

CREATE TABLE IF NOT EXISTS "AccountManager" (
    "id" SERIAL NOT NULL,
    "partner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccountManager_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AccountManager_partner_key" ON "AccountManager"("partner");

CREATE TABLE IF NOT EXISTS "OutboundMessage" (
    "id" SERIAL NOT NULL,
    "channel" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "html" TEXT NOT NULL DEFAULT '',
    "payload" JSONB,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "projectId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OutboundMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "OutboundMessage_createdAt_idx" ON "OutboundMessage"("createdAt");

CREATE TABLE IF NOT EXISTS "MessagingConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "teamsWebhookUrl" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MessagingConfig_pkey" PRIMARY KEY ("id")
);
