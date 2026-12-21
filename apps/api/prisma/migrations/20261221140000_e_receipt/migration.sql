-- e-receipt (entervo.core): each cell computer's subdomain naming wish, and
-- the credentials DevOps hands the requester when the tenant is set up.
ALTER TABLE "CellComputer" ADD COLUMN IF NOT EXISTS "subdomain" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "handover" JSONB;
