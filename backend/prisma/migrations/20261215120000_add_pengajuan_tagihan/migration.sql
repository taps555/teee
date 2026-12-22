-- Migration: Pengajuan Tagihan (Pelaksana)
-- Idempotent: aman dijalankan walau ensureSchemaColumns() di backend sudah
-- lebih dulu membuat enum/tabel/kolom saat container boot.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "SumberTagihan" AS ENUM ('MANUAL', 'PENGAJUAN_TAGIHAN');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "label_tagihan" (
    "id" TEXT NOT NULL,
    "nama" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "urutan" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "label_tagihan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "label_tagihan_nama_key" ON "label_tagihan"("nama");

-- AlterTable (additive: data lama otomatis sumber = MANUAL)
ALTER TABLE "InvoiceOperasional"
ADD COLUMN IF NOT EXISTS "sumber" "SumberTagihan" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN IF NOT EXISTS "namaPengajuan" TEXT,
ADD COLUMN IF NOT EXISTS "labelTagihanId" TEXT,
ADD COLUMN IF NOT EXISTS "labelNama" TEXT,
ADD COLUMN IF NOT EXISTS "pengajuId" TEXT,
ADD COLUMN IF NOT EXISTS "buktiInvoiceUrl" TEXT,
ADD COLUMN IF NOT EXISTS "buktiGambar" JSONB,
ADD COLUMN IF NOT EXISTS "rejectReason" TEXT,
ADD COLUMN IF NOT EXISTS "rejectedById" TEXT,
ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "financeClearedAt" TIMESTAMP(3);

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_labelTagihanId_fkey"
    FOREIGN KEY ("labelTagihanId") REFERENCES "label_tagihan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_pengajuId_fkey"
    FOREIGN KEY ("pengajuId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_rejectedById_fkey"
    FOREIGN KEY ("rejectedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Seed 10 label default Pengajuan Tagihan (idempotent)
INSERT INTO "label_tagihan" ("id", "nama", "isDefault", "urutan", "createdAt", "updatedAt") VALUES
('lbl_transportasi', 'Transportasi', true, 1, NOW(), NOW()),
('lbl_bensin', 'Bensin', true, 2, NOW(), NOW()),
('lbl_akomodasi', 'Akomodasi', true, 3, NOW(), NOW()),
('lbl_makan_lembur', 'Makan Lembur', true, 4, NOW(), NOW()),
('lbl_borongan_sipil', 'Biaya Jasa Borongan Sipil', true, 5, NOW(), NOW()),
('lbl_borongan_interior', 'Biaya Jasa Borongan Interior', true, 6, NOW(), NOW()),
('lbl_borongan_mep', 'Biaya Jasa Borongan MEP', true, 7, NOW(), NOW()),
('lbl_borongan_kaca_aluminium', 'Biaya Jasa Borongan Kaca dan Aluminium', true, 8, NOW(), NOW()),
('lbl_borongan_besi', 'Biaya Jasa Borongan Besi', true, 9, NOW(), NOW()),
('lbl_borongan_pembersihan', 'Biaya Jasa Borongan Pembersihan', true, 10, NOW(), NOW())
ON CONFLICT ("nama") DO NOTHING;
