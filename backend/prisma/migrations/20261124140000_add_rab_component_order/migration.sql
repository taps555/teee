-- Urutan komponen AHSP pada item RAB.
ALTER TABLE "RabItemComponent" ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0;
