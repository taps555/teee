-- Link opsional RabItemComponent ke master PriceItem
ALTER TABLE "RabItemComponent" ADD COLUMN IF NOT EXISTS "priceItemId" TEXT;
CREATE INDEX IF NOT EXISTS "RabItemComponent_priceItemId_idx" ON "RabItemComponent"("priceItemId");
-- onDelete: SetNull di Prisma => FK dengan ON DELETE SET NULL
ALTER TABLE "RabItemComponent" ADD CONSTRAINT "RabItemComponent_priceItemId_fkey"
  FOREIGN KEY ("priceItemId") REFERENCES "PriceItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
