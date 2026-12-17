-- Ringkasan spesifikasi inputan (teks bebas) per item RAB, tampil di sub baris.
ALTER TABLE "RabItem" ADD COLUMN IF NOT EXISTS "specification" TEXT;
