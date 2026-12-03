-- CreateTable
CREATE TABLE IF NOT EXISTS "DailyProgressSubcon" (
    "id" TEXT NOT NULL,
    "spkContractId" TEXT NOT NULL,
    "poJasaItemId" TEXT NOT NULL,
    "rabItemId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "progressPercent" DECIMAL(6,2) NOT NULL,
    "photoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyProgressSubcon_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "DailyProgressSubcon_spkContractId_poJasaItemId_date_key" ON "DailyProgressSubcon"("spkContractId", "poJasaItemId", "date");
CREATE INDEX IF NOT EXISTS "DailyProgressSubcon_spkContractId_idx" ON "DailyProgressSubcon"("spkContractId");
CREATE INDEX IF NOT EXISTS "DailyProgressSubcon_poJasaItemId_idx" ON "DailyProgressSubcon"("poJasaItemId");
CREATE INDEX IF NOT EXISTS "DailyProgressSubcon_rabItemId_idx" ON "DailyProgressSubcon"("rabItemId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DailyProgressSubcon_spkContractId_fkey'
    ) THEN
        ALTER TABLE "DailyProgressSubcon" ADD CONSTRAINT "DailyProgressSubcon_spkContractId_fkey"
        FOREIGN KEY ("spkContractId") REFERENCES "SpkContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
