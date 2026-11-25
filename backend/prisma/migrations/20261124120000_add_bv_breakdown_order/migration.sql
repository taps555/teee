-- Urutan baris breakdown dimensi BV supaya tidak berpindah sendiri.
ALTER TABLE "BvBreakdown" ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0;
