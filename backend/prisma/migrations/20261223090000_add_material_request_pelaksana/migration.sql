-- Migration: Permintaan Material dari Pelaksana (Kelola Material)
-- Idempotent: aman dijalankan walau ensureSchemaColumns() di backend sudah
-- lebih dulu membuat enum/tabel/kolom saat container boot.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "RequestMaterialSource" AS ENUM ('RAB', 'MANUAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "MaterialRequestPelaksana" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "requestedById" TEXT,
    "requestedByName" TEXT,
    "isMigration" BOOLEAN NOT NULL DEFAULT false,
    "tanggalDibutuhkan" TIMESTAMP(3),
    "catatan" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialRequestPelaksana_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "MaterialRequestPelaksanaItem" (
    "id" TEXT NOT NULL,
    "headerId" TEXT NOT NULL,
    "projectId" TEXT,
    "type" "RequestMaterialSource" NOT NULL DEFAULT 'RAB',
    "rabItemId" TEXT,
    "materialRequestItemId" TEXT,
    "rabItemName" TEXT,
    "groupName" TEXT,
    "jobName" TEXT,
    "itemName" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qty" DOUBLE PRECISION NOT NULL,
    "tanggalDibutuhkan" TIMESTAMP(3),
    "keterangan" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialRequestPelaksanaItem_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "PurchaseOrderItem"
ADD COLUMN IF NOT EXISTS "requestItemId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestPelaksana_projectId_createdAt_idx" ON "MaterialRequestPelaksana"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestPelaksanaItem_headerId_idx" ON "MaterialRequestPelaksanaItem"("headerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestPelaksanaItem_projectId_idx" ON "MaterialRequestPelaksanaItem"("projectId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestPelaksanaItem_rabItemId_idx" ON "MaterialRequestPelaksanaItem"("rabItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestPelaksanaItem_materialRequestItemId_idx" ON "MaterialRequestPelaksanaItem"("materialRequestItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PurchaseOrderItem_requestItemId_idx" ON "PurchaseOrderItem"("requestItemId");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "MaterialRequestPelaksana" ADD CONSTRAINT "MaterialRequestPelaksana_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MaterialRequestPelaksana" ADD CONSTRAINT "MaterialRequestPelaksana_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MaterialRequestPelaksanaItem" ADD CONSTRAINT "MaterialRequestPelaksanaItem_headerId_fkey"
    FOREIGN KEY ("headerId") REFERENCES "MaterialRequestPelaksana"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MaterialRequestPelaksanaItem" ADD CONSTRAINT "MaterialRequestPelaksanaItem_rabItemId_fkey"
    FOREIGN KEY ("rabItemId") REFERENCES "RabItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "MaterialRequestPelaksanaItem" ADD CONSTRAINT "MaterialRequestPelaksanaItem_materialRequestItemId_fkey"
    FOREIGN KEY ("materialRequestItemId") REFERENCES "MaterialRequestItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_requestItemId_fkey"
    FOREIGN KEY ("requestItemId") REFERENCES "MaterialRequestPelaksanaItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
