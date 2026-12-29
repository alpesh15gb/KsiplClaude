-- CreateEnum
CREATE TYPE "QsWorkKind" AS ENUM ('RA_BILL', 'SUB_BILL', 'SUPPLIER_BILL', 'WORK_ORDER', 'MEASUREMENT', 'PROGRAM', 'REPORT', 'MEETING', 'SITE_VISIT', 'OTHER');

-- AlterEnum
ALTER TYPE "TimesheetMode" ADD VALUE 'QS';

-- AlterTable
ALTER TABLE "TimesheetEntry" ADD COLUMN     "qsItemId" TEXT,
ADD COLUMN     "qsKind" "QsWorkKind",
ADD COLUMN     "qsStage" TEXT;

-- CreateTable
CREATE TABLE "QsItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" "QsWorkKind" NOT NULL,
    "refNo" TEXT,
    "title" TEXT NOT NULL,
    "party" TEXT,
    "amountPaise" BIGINT,
    "certifiedPaise" BIGINT,
    "stage" TEXT NOT NULL,
    "periodLabel" TEXT,
    "dueDate" DATE,
    "meetingAt" TIMESTAMP(3),
    "ownerEmployeeId" TEXT,
    "notes" TEXT,
    "actionPoints" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QsItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QsItemEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT NOT NULL,
    "note" TEXT,
    "byEmployeeId" TEXT,
    "byUserId" TEXT NOT NULL,
    "entryId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QsItemEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "comment" TEXT,
    "totalMinutes" INTEGER,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "byEmployeeId" TEXT,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimesheetReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QsItem_tenantId_projectId_kind_idx" ON "QsItem"("tenantId", "projectId", "kind");

-- CreateIndex
CREATE INDEX "QsItem_tenantId_kind_stage_idx" ON "QsItem"("tenantId", "kind", "stage");

-- CreateIndex
CREATE INDEX "QsItem_tenantId_ownerEmployeeId_idx" ON "QsItem"("tenantId", "ownerEmployeeId");

-- CreateIndex
CREATE INDEX "QsItemEvent_itemId_at_idx" ON "QsItemEvent"("itemId", "at");

-- CreateIndex
CREATE INDEX "TimesheetReview_timesheetId_at_idx" ON "TimesheetReview"("timesheetId", "at");

-- CreateIndex
CREATE INDEX "TimesheetEntry_qsItemId_idx" ON "TimesheetEntry"("qsItemId");

-- CreateIndex
CREATE INDEX "TimesheetEntry_tenantId_qsKind_workDate_idx" ON "TimesheetEntry"("tenantId", "qsKind", "workDate");

-- AddForeignKey
ALTER TABLE "QsItemEvent" ADD CONSTRAINT "QsItemEvent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "QsItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetReview" ADD CONSTRAINT "TimesheetReview_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_qsItemId_fkey" FOREIGN KEY ("qsItemId") REFERENCES "QsItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

