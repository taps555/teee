-- Teks SPK Subcon yang bisa diedit user sebelum terbit (JSON: {key: teks}).
ALTER TABLE "SpkContract" ADD COLUMN IF NOT EXISTS "documentText" JSONB;
