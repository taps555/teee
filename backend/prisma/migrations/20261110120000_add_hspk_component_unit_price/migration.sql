ALTER TABLE "JobComponent" ADD COLUMN "unitPrice" DECIMAL(18,4);

UPDATE "JobComponent" AS jc
SET "unitPrice" = pi."price"
FROM "PriceItem" AS pi
WHERE jc."priceItemId" = pi."id"
  AND jc."unitPrice" IS NULL;
