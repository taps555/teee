-- Tujuan distribusi komponen (PURCHASING | PELAKSANA | BOTH)
ALTER TABLE "RabItemComponent"
  ADD COLUMN IF NOT EXISTS "distributionTarget" TEXT;

-- Pecahan material: baris anak menunjuk induknya
ALTER TABLE "RabItemComponent"
  ADD COLUMN IF NOT EXISTS "parentId" TEXT;

CREATE INDEX IF NOT EXISTS "RabItemComponent_parentId_idx"
  ON "RabItemComponent" ("parentId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'RabItemComponent_parentId_fkey'
  ) THEN
    ALTER TABLE "RabItemComponent"
      ADD CONSTRAINT "RabItemComponent_parentId_fkey"
      FOREIGN KEY ("parentId") REFERENCES "RabItemComponent"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
