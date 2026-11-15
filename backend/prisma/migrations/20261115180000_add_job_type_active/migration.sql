-- Status aktif untuk master HSPK/AHSP.
-- Nonaktif dipakai sebagai pengganti hapus permanen supaya BV/RAB lama
-- tidak kehilangan sumber AHSP-nya.
ALTER TABLE "JobType" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "JobType_isActive_idx" ON "JobType" ("isActive");
