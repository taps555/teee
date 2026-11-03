-- Tambah kolom grade per baris komponen RAB (default A = sesuai master)
ALTER TABLE "RabItemComponent" ADD COLUMN IF NOT EXISTS "grade" TEXT NOT NULL DEFAULT 'A';
