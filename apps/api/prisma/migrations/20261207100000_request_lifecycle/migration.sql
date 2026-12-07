-- Request lifecycle: history, optimistic locking, idempotent submit.
-- Re-runnable, like the migrations before it.

ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "submissionKey" TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "sentBackFrom" TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS "Project_submissionKey_key" ON "Project"("submissionKey");

CREATE TABLE IF NOT EXISTS "ProjectEvent" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "message" TEXT NOT NULL DEFAULT '',
    "sections" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProjectEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ProjectEvent_projectId_createdAt_idx" ON "ProjectEvent"("projectId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "ProjectEvent" ADD CONSTRAINT "ProjectEvent_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Requests from before the history existed start theirs at submission, and
-- at going live for the ones already onboarded.
INSERT INTO "ProjectEvent" ("projectId", "kind", "actorName", "toStatus", "createdAt")
SELECT p."id", 'submitted', p."pm", CASE WHEN p."kind" = 'change' AND NOT p."requiresSalesOrder" THEN 'approved' ELSE 'sales-approval' END, p."createdAt"
FROM "Project" p
WHERE NOT EXISTS (SELECT 1 FROM "ProjectEvent" e WHERE e."projectId" = p."id");

INSERT INTO "ProjectEvent" ("projectId", "kind", "actorName", "fromStatus", "toStatus", "createdAt")
SELECT p."id", 'deployed', 'DevOps', 'approved', 'onboarded', p."onboardedAt"
FROM "Project" p
WHERE p."status" = 'onboarded' AND p."onboardedAt" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "ProjectEvent" e WHERE e."projectId" = p."id" AND e."kind" = 'deployed');
