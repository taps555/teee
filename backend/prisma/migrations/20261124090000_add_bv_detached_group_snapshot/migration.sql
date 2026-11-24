-- Snapshot nama & urutan group RAB saat baris BV dilepas (group RAB dihapus).
ALTER TABLE "BvItem" ADD COLUMN "detachedGroupName" TEXT;
ALTER TABLE "BvItem" ADD COLUMN "detachedGroupOrder" INTEGER;
