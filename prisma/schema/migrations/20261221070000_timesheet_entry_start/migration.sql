-- Visual day timeline: when a block of work started, in minutes after midnight IST.
-- Nullable: entries typed as plain hours keep no time of day.
ALTER TABLE "TimesheetEntry" ADD COLUMN "startMinute" INTEGER;
