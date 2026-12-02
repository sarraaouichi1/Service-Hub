-- v1.2: Sales Order Number, onboarding date, and a saved All Projects view
-- per user. Re-runnable, like the migrations before it.
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "salesOrderNumber" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "onboardedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "projectsView" JSONB;
