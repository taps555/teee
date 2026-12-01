-- Tambah dukungan item berbasis unit pada DesignQuotation.
ALTER TABLE "DesignQuotation" ALTER COLUMN "item3dVolume" SET DEFAULT 0;
ALTER TABLE "DesignQuotation" ALTER COLUMN "item3dPrice" SET DEFAULT 0;
ALTER TABLE "DesignQuotation" ALTER COLUMN "item2dVolume" SET DEFAULT 0;
ALTER TABLE "DesignQuotation" ALTER COLUMN "item2dPrice" SET DEFAULT 0;
ALTER TABLE "DesignQuotation" ADD COLUMN IF NOT EXISTS "unitCount" DECIMAL(14,4) NOT NULL DEFAULT 0;
ALTER TABLE "DesignQuotation" ADD COLUMN IF NOT EXISTS "unitPrice" DECIMAL(18,2) NOT NULL DEFAULT 0;
