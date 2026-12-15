-- The product sheets' other car park rows, kept as one JSON object per facility.
ALTER TABLE "Facility" ADD COLUMN "details" JSONB NOT NULL DEFAULT '{}';
