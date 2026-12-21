-- The notification inbox: every notification belongs to one person, records
-- when it was read and which step sent it, and action-needed ones record when
-- the request moved on.

-- The seeded "for everyone" rows become one copy each, so one person marking
-- them read no longer marks them read for everybody.
INSERT INTO "Notification" ("type", "title", "desc", "time", "read", "color", "iconColor", "userId", "projectId", "link", "createdAt")
SELECT n."type", n."title", n."desc", n."time", n."read", n."color", n."iconColor", u."id", n."projectId", n."link", n."createdAt"
FROM "Notification" n CROSS JOIN "User" u
WHERE n."userId" IS NULL;
DELETE FROM "Notification" WHERE "userId" IS NULL;
DELETE FROM "Notification" n WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = n."userId");

ALTER TABLE "Notification" ADD COLUMN "event" TEXT;
ALTER TABLE "Notification" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'update';
ALTER TABLE "Notification" ADD COLUMN "actorName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Notification" ADD COLUMN "readAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN "projectStatus" TEXT;
ALTER TABLE "Notification" ADD COLUMN "handledAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN "handledBy" TEXT;
UPDATE "Notification" SET "readAt" = "createdAt" WHERE "read";

-- Colours are the screen's to choose (data/display.ts); the time is createdAt.
ALTER TABLE "Notification" DROP COLUMN "read";
ALTER TABLE "Notification" DROP COLUMN "time";
ALTER TABLE "Notification" DROP COLUMN "color";
ALTER TABLE "Notification" DROP COLUMN "iconColor";

ALTER TABLE "Notification" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX IF EXISTS "Notification_userId_idx";
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX "Notification_projectId_idx" ON "Notification"("projectId");
