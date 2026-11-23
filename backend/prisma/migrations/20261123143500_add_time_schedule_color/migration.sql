-- CreateTable
CREATE TABLE IF NOT EXISTS "TimeScheduleColor" (
    "id" TEXT NOT NULL,
    "timeScheduleId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "color" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeScheduleColor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TimeScheduleColor_timeScheduleId_idx" ON "TimeScheduleColor"("timeScheduleId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'TimeScheduleColor_timeScheduleId_fkey'
    ) THEN
        ALTER TABLE "TimeScheduleColor" ADD CONSTRAINT "TimeScheduleColor_timeScheduleId_fkey" 
        FOREIGN KEY ("timeScheduleId") REFERENCES "TimeSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
