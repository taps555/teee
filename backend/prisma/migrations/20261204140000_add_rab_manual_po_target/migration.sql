-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ManualPoTarget') THEN
        CREATE TYPE "ManualPoTarget" AS ENUM ('MATERIAL', 'JASA');
    END IF;
END $$;

-- AlterTable RabItem
ALTER TABLE "RabItem"
ADD COLUMN IF NOT EXISTS "manualPoTarget" "ManualPoTarget";

-- AlterTable MaterialRequestItem
ALTER TABLE "MaterialRequestItem"
ADD COLUMN IF NOT EXISTS "rabItemId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MaterialRequestItem_rabItemId_idx" ON "MaterialRequestItem"("rabItemId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'MaterialRequestItem_rabItemId_fkey'
    ) THEN
        ALTER TABLE "MaterialRequestItem" ADD CONSTRAINT "MaterialRequestItem_rabItemId_fkey"
        FOREIGN KEY ("rabItemId") REFERENCES "RabItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
