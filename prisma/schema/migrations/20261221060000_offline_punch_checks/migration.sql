-- CreateEnum
CREATE TYPE "AttendanceSuspectPunchAction" AS ENUM ('RECORD_FOR_APPROVAL', 'FLAG_ONLY');

-- AlterEnum
ALTER TYPE "AttendanceAlertKind" ADD VALUE 'SUSPECT_PUNCH';

-- AlterTable
ALTER TABLE "AttendanceSettings" ADD COLUMN     "offlinePunchDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "suspectPunchAction" "AttendanceSuspectPunchAction" NOT NULL DEFAULT 'RECORD_FOR_APPROVAL';

