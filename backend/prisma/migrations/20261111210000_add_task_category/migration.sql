-- CreateTable
CREATE TABLE IF NOT EXISTS "task_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "task_categories_name_key" ON "task_categories"("name");

-- AlterTable
ALTER TABLE "TaskItem" ADD COLUMN IF NOT EXISTS "category_id" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskItem_category_id_idx" ON "TaskItem"("category_id");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'TaskItem_category_id_fkey'
  ) THEN
    ALTER TABLE "TaskItem" ADD CONSTRAINT "TaskItem_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "task_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

