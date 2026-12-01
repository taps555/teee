-- Tambah kolom unit pada SurveyDimension untuk input benda tanpa P/L/T.
ALTER TABLE "SurveyDimension" ADD COLUMN IF NOT EXISTS "unit" DECIMAL(10,4);
