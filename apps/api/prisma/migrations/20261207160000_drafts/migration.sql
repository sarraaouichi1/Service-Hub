-- Several drafts per person. The one draft each person had becomes their
-- first; re-runnable like the migrations before it.

CREATE TABLE IF NOT EXISTS "Draft" (
    "id" SERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "origin" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Draft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "Draft_userId_updatedAt_idx" ON "Draft"("userId", "updatedAt");

DO $$ BEGIN
  ALTER TABLE "Draft" ADD CONSTRAINT "Draft_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'OnboardingDraft') THEN
    INSERT INTO "Draft" ("userId", "data", "createdAt", "updatedAt")
    SELECT d."userId", d."data", d."updatedAt", d."updatedAt" FROM "OnboardingDraft" d
    WHERE NOT EXISTS (SELECT 1 FROM "Draft" x WHERE x."userId" = d."userId");
    DROP TABLE "OnboardingDraft";
  END IF;
END $$;
