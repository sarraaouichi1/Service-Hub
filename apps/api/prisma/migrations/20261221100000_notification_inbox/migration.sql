-- The notification inbox: every notification belongs to one person, records
-- when it was read and which step sent it, and action-needed ones record when
-- the request moved on.
--
-- Written to run on a database that already has some of these columns (one
-- that ran an unreleased build added "event"): every step checks first, so it
-- brings any such database to the same shape as a fresh one.

ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "event" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "category" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "actorName" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "readAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "projectStatus" TEXT;
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "handledAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "handledBy" TEXT;

DO $$
DECLARE col text;
BEGIN
  -- A column added earlier with another type (an enum, say) becomes text, as Prisma expects.
  FOREACH col IN ARRAY ARRAY['event', 'category', 'actorName', 'projectStatus', 'handledBy'] LOOP
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'Notification' AND column_name = col) <> 'text' THEN
      EXECUTE format('ALTER TABLE "Notification" ALTER COLUMN %I TYPE TEXT USING %I::text', col, col);
    END IF;
  END LOOP;
  FOREACH col IN ARRAY ARRAY['readAt', 'handledAt'] LOOP
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'Notification' AND column_name = col) <> 'timestamp without time zone' THEN
      EXECUTE format('ALTER TABLE "Notification" ALTER COLUMN %I TYPE TIMESTAMP(3) USING %I::timestamp', col, col);
    END IF;
  END LOOP;

  -- What was read is read: the old flag becomes a time.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'Notification' AND column_name = 'read') THEN
    UPDATE "Notification" SET "readAt" = "createdAt" WHERE "read" AND "readAt" IS NULL;
  END IF;
END $$;

-- Colours are the screen's to choose (data/display.ts); the time is createdAt.
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "read";
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "time";
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "color";
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "iconColor";

UPDATE "Notification" SET "category" = 'update' WHERE "category" IS NULL;
UPDATE "Notification" SET "actorName" = '' WHERE "actorName" IS NULL;
ALTER TABLE "Notification" ALTER COLUMN "category" SET DEFAULT 'update';
ALTER TABLE "Notification" ALTER COLUMN "category" SET NOT NULL;
ALTER TABLE "Notification" ALTER COLUMN "actorName" SET DEFAULT '';
ALTER TABLE "Notification" ALTER COLUMN "actorName" SET NOT NULL;

-- The seeded "for everyone" rows become one copy each, so one person marking
-- them read no longer marks them read for everybody.
INSERT INTO "Notification" ("type", "title", "desc", "event", "category", "actorName", "readAt", "userId", "projectId", "link", "createdAt")
SELECT n."type", n."title", n."desc", n."event", n."category", n."actorName", n."readAt", u."id", n."projectId", n."link", n."createdAt"
FROM "Notification" n CROSS JOIN "User" u
WHERE n."userId" IS NULL;
DELETE FROM "Notification" WHERE "userId" IS NULL;
DELETE FROM "Notification" n WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = n."userId");

ALTER TABLE "Notification" ALTER COLUMN "userId" SET NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Notification_userId_fkey') THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DROP INDEX IF EXISTS "Notification_userId_idx";
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_projectId_idx" ON "Notification"("projectId");
