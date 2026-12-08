-- Set by prisma/clean-demo.ts: the seed stops putting the example requests back.
ALTER TABLE "PlatformSetting" ADD COLUMN "exampleDataRemoved" BOOLEAN NOT NULL DEFAULT false;
