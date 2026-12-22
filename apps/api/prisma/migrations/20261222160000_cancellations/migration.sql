-- v1.12: cancellations — a product's end date, its switch-off and the end of invoicing.
CREATE TABLE IF NOT EXISTS "Cancellation" (
    "id" SERIAL NOT NULL,
    "installationId" INTEGER NOT NULL,
    "products" TEXT[],
    "endsOn" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "recordedById" TEXT,
    "recordedByName" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "noticeSentAt" TIMESTAMP(3),
    "deactivatedAt" TIMESTAMP(3),
    "switchedOffAt" TIMESTAMP(3),
    "switchedOffBy" TEXT NOT NULL DEFAULT '',
    "invoicingStoppedAt" TIMESTAMP(3),
    "invoicingStoppedBy" TEXT NOT NULL DEFAULT '',
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnBy" TEXT NOT NULL DEFAULT '',
    "withdrawReason" TEXT NOT NULL DEFAULT '',
    "remindedOn" TEXT NOT NULL DEFAULT '',
    "escalatedAt" TIMESTAMP(3),
    CONSTRAINT "Cancellation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Cancellation_status_idx" ON "Cancellation"("status");
CREATE INDEX IF NOT EXISTS "Cancellation_installationId_idx" ON "Cancellation"("installationId");
DO $$ BEGIN
  ALTER TABLE "Cancellation" ADD CONSTRAINT "Cancellation_installationId_fkey"
    FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "cancellationId" INTEGER;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "task" TEXT;

ALTER TABLE "PlatformSetting" ADD COLUMN IF NOT EXISTS "cancellationNoticeDays" INTEGER NOT NULL DEFAULT 14;
ALTER TABLE "PlatformSetting" ADD COLUMN IF NOT EXISTS "cancellationEscalationDays" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "PlatformSetting" ADD COLUMN IF NOT EXISTS "cancellationsCheckedOn" TEXT NOT NULL DEFAULT '';
