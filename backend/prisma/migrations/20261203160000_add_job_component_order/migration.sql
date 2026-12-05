-- Urutan tampil komponen HSPK per section (UPAH/BAHAN/ALAT).
ALTER TABLE "JobComponent" ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0;

-- Backfill awal: ikuti urutan id supaya tampilan lama tidak berubah acak.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "jobTypeId", section ORDER BY id) - 1 AS rn
  FROM "JobComponent"
)
UPDATE "JobComponent" c
SET "order" = ranked.rn
FROM ranked
WHERE c.id = ranked.id;
