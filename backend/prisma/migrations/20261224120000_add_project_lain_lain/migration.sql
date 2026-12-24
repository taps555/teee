-- Migration: Project Lain-Lain untuk Pengajuan Tagihan
-- Idempotent: aman dijalankan berulang & selaras dengan ensureSchemaColumns().

-- projectId boleh kosong (pengajuan di luar project yang ada)
ALTER TABLE "InvoiceOperasional" ALTER COLUMN "projectId" DROP NOT NULL;

-- Nama project bebas untuk opsi "Project Lain-Lain"
ALTER TABLE "InvoiceOperasional" ADD COLUMN IF NOT EXISTS "projectNamaManual" TEXT;
