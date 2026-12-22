-- CreateEnum
CREATE TYPE "SumberTagihan" AS ENUM ('MANUAL', 'PENGAJUAN_TAGIHAN');

-- CreateTable
CREATE TABLE "label_tagihan" (
    "id" TEXT NOT NULL,
    "nama" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "urutan" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "label_tagihan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "label_tagihan_nama_key" ON "label_tagihan"("nama");

-- AlterTable (additive: data lama otomatis sumber = MANUAL)
ALTER TABLE "InvoiceOperasional"
ADD COLUMN "sumber" "SumberTagihan" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "namaPengajuan" TEXT,
ADD COLUMN "labelTagihanId" TEXT,
ADD COLUMN "labelNama" TEXT,
ADD COLUMN "pengajuId" TEXT,
ADD COLUMN "buktiInvoiceUrl" TEXT,
ADD COLUMN "buktiGambar" JSONB,
ADD COLUMN "rejectReason" TEXT,
ADD COLUMN "rejectedById" TEXT,
ADD COLUMN "rejectedAt" TIMESTAMP(3),
ADD COLUMN "submittedAt" TIMESTAMP(3),
ADD COLUMN "financeClearedAt" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_labelTagihanId_fkey" FOREIGN KEY ("labelTagihanId") REFERENCES "label_tagihan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_pengajuId_fkey" FOREIGN KEY ("pengajuId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceOperasional" ADD CONSTRAINT "InvoiceOperasional_rejectedById_fkey" FOREIGN KEY ("rejectedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
