-- v1.3: customers, installations and what they own (products, car parks,
-- cell computers), change requests on projects, and installation history.
-- Re-runnable, like the migrations before it. Existing projects are linked
-- and onboarded ones turned into installations by the API on start
-- (src/data/syncInstallations.ts), which needs the shared mapping code.
-- AlterTable
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "changeSummary" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN IF NOT EXISTS "customerId" INTEGER,
ADD COLUMN IF NOT EXISTS "installationId" INTEGER,
ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'onboarding',
ADD COLUMN IF NOT EXISTS "requiresSalesOrder" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "customerId" INTEGER;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Customer" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "operatorId" TEXT,
    "country" TEXT NOT NULL DEFAULT '',
    "partner" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "techEmail" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Installation" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT '',
    "lang" TEXT NOT NULL DEFAULT '',
    "currency" TEXT NOT NULL DEFAULT '',
    "decimals" TEXT NOT NULL DEFAULT '',
    "vat" TEXT NOT NULL DEFAULT '',
    "domain" TEXT NOT NULL DEFAULT '',
    "version" TEXT NOT NULL DEFAULT '',
    "pspProvider" TEXT NOT NULL DEFAULT '',
    "pspSettings" JSONB,
    "pspSecrets" JSONB,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Installation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ProductSubscription" (
    "id" SERIAL NOT NULL,
    "installationId" INTEGER NOT NULL,
    "product" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "salesOrderNumber" TEXT NOT NULL DEFAULT '',
    "contractValidUntil" TEXT NOT NULL DEFAULT '',
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "projectId" INTEGER,

    CONSTRAINT "ProductSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CellComputer" (
    "id" SERIAL NOT NULL,
    "installationId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "cellId" TEXT NOT NULL DEFAULT '',
    "ip" TEXT NOT NULL DEFAULT '',
    "port" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "uiUserId" TEXT NOT NULL DEFAULT '',
    "uiPassword" TEXT NOT NULL DEFAULT '',
    "deviceId" TEXT NOT NULL DEFAULT '',
    "sshPort" TEXT NOT NULL DEFAULT '',
    "hostName" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "cashierContractId" TEXT NOT NULL DEFAULT '',
    "cashierConsumerId" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "CellComputer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Facility" (
    "id" SERIAL NOT NULL,
    "installationId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "carparkType" TEXT NOT NULL DEFAULT '',
    "timezone" TEXT NOT NULL DEFAULT '',
    "inpayEntry" TEXT NOT NULL DEFAULT '',
    "inpayPayment" TEXT NOT NULL DEFAULT '',
    "parentKey" TEXT NOT NULL DEFAULT '',
    "cellComputerId" INTEGER,
    "services" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mediaTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "Facility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InstallationRevision" (
    "id" SERIAL NOT NULL,
    "installationId" INTEGER NOT NULL,
    "projectId" INTEGER,
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "summary" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "InstallationRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Customer_operatorId_key" ON "Customer"("operatorId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Customer_name_idx" ON "Customer"("name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Customer_partner_idx" ON "Customer"("partner");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Installation_customerId_idx" ON "Installation"("customerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Installation_name_idx" ON "Installation"("name");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ProductSubscription_installationId_product_key" ON "ProductSubscription"("installationId", "product");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CellComputer_installationId_key_key" ON "CellComputer"("installationId", "key");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Facility_installationId_key_key" ON "Facility"("installationId", "key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InstallationRevision_installationId_idx" ON "InstallationRevision"("installationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Project_customerId_idx" ON "Project"("customerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Project_installationId_idx" ON "Project"("installationId");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'User_customerId_fkey') THEN
    ALTER TABLE "User" ADD CONSTRAINT "User_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_customerId_fkey') THEN
    ALTER TABLE "Project" ADD CONSTRAINT "Project_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_installationId_fkey') THEN
    ALTER TABLE "Project" ADD CONSTRAINT "Project_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Installation_customerId_fkey') THEN
    ALTER TABLE "Installation" ADD CONSTRAINT "Installation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProductSubscription_installationId_fkey') THEN
    ALTER TABLE "ProductSubscription" ADD CONSTRAINT "ProductSubscription_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CellComputer_installationId_fkey') THEN
    ALTER TABLE "CellComputer" ADD CONSTRAINT "CellComputer_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Facility_installationId_fkey') THEN
    ALTER TABLE "Facility" ADD CONSTRAINT "Facility_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Facility_cellComputerId_fkey') THEN
    ALTER TABLE "Facility" ADD CONSTRAINT "Facility_cellComputerId_fkey" FOREIGN KEY ("cellComputerId") REFERENCES "CellComputer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InstallationRevision_installationId_fkey') THEN
    ALTER TABLE "InstallationRevision" ADD CONSTRAINT "InstallationRevision_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

