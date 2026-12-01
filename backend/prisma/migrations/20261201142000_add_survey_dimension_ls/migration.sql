-- Tambah kolom ls (Langsam, maksimal 1) pada SurveyDimension.
ALTER TABLE "SurveyDimension" ADD COLUMN IF NOT EXISTS "ls" DECIMAL(10,4);
