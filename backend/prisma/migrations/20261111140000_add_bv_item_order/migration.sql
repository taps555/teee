-- F-02: kolom urutan tampil untuk BvItem (drag-and-drop reordering)
ALTER TABLE "BvItem" ADD COLUMN IF NOT EXISTS "order" INTEGER NOT NULL DEFAULT 0;

-- Backfill urutan awal mengikuti createdAt agar tampilan tidak berubah.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "projectId", "parentBvItemId" ORDER BY "createdAt" ASC) - 1 AS rn
  FROM "BvItem"
)
UPDATE "BvItem" b
SET "order" = ranked.rn
FROM ranked
WHERE b.id = ranked.id;
