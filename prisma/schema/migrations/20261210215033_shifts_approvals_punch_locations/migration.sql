-- CreateEnum
CREATE TYPE "OutsidePunchApproval" AS ENUM ('ANY_ONE', 'BOTH');

-- CreateEnum
CREATE TYPE "ShiftType" AS ENUM ('FIXED', 'FLEXIBLE');

-- CreateEnum
CREATE TYPE "RosterSource" AS ENUM ('PLAN', 'MANUAL', 'CSV');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'CANCELLED', 'AUTO_APPROVED');

-- CreateEnum
CREATE TYPE "ApprovalStepSource" AS ENUM ('RULE', 'GRANT', 'FALLBACK', 'ESCALATION', 'REASSIGN');

-- CreateEnum
CREATE TYPE "ApprovalStepStatus" AS ENUM ('WAITING', 'APPROVED', 'REJECTED', 'SKIPPED', 'ESCALATED', 'REASSIGNED');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "outsidePunchApproval" "OutsidePunchApproval" NOT NULL DEFAULT 'ANY_ONE';

-- CreateTable
CREATE TABLE "EmployeePunchLocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "geofenceId" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "EmployeePunchLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ShiftType" NOT NULL DEFAULT 'FIXED',
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "crossesMidnight" BOOLEAN NOT NULL DEFAULT false,
    "breakMinutes" INTEGER NOT NULL DEFAULT 30,
    "requiredMinutes" INTEGER,
    "bandStart" TEXT,
    "bandEnd" TEXT,
    "coreStart" TEXT,
    "coreEnd" TEXT,
    "graceInMin" INTEGER NOT NULL DEFAULT 10,
    "graceOutMin" INTEGER NOT NULL DEFAULT 10,
    "fullDayMinMinutes" INTEGER NOT NULL DEFAULT 450,
    "halfDayMinMinutes" INTEGER NOT NULL DEFAULT 240,
    "veryLateAfterMin" INTEGER,
    "otAfterMin" INTEGER,
    "windowBeforeMin" INTEGER NOT NULL DEFAULT 240,
    "windowAfterMin" INTEGER NOT NULL DEFAULT 360,
    "colour" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftRotation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cycleDays" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftRotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyOffPattern" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rule" JSONB NOT NULL,
    "halfDayOffs" JSONB,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyOffPattern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeShiftPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "shiftId" TEXT,
    "rotationId" TEXT,
    "rotationStartDate" DATE,
    "weeklyOffPatternId" TEXT,
    "autoDetectShift" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "EmployeeShiftPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "shiftId" TEXT,
    "isWeeklyOff" BOOLEAN NOT NULL DEFAULT false,
    "source" "RosterSource" NOT NULL DEFAULT 'PLAN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "requestType" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "requesterEmployeeId" TEXT NOT NULL,
    "ruleId" TEXT,
    "ruleVersion" INTEGER,
    "chainSnapshot" JSONB NOT NULL DEFAULT '{}',
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "currentStepOrder" INTEGER NOT NULL DEFAULT 1,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalStep" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "approverEmployeeId" TEXT NOT NULL,
    "actedByUserId" TEXT,
    "delegatedFromEmployeeId" TEXT,
    "source" "ApprovalStepSource" NOT NULL DEFAULT 'RULE',
    "status" "ApprovalStepStatus" NOT NULL DEFAULT 'WAITING',
    "dueAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "comment" TEXT,

    CONSTRAINT "ApprovalStep_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeePunchLocation_tenantId_geofenceId_idx" ON "EmployeePunchLocation"("tenantId", "geofenceId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeePunchLocation_tenantId_employeeId_geofenceId_validF_key" ON "EmployeePunchLocation"("tenantId", "employeeId", "geofenceId", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_tenantId_code_key" ON "Shift"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftRotation_tenantId_name_key" ON "ShiftRotation"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyOffPattern_tenantId_name_key" ON "WeeklyOffPattern"("tenantId", "name");

-- CreateIndex
CREATE INDEX "EmployeeShiftPlan_tenantId_employeeId_validFrom_idx" ON "EmployeeShiftPlan"("tenantId", "employeeId", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "ShiftAssignment_tenantId_employeeId_date_key" ON "ShiftAssignment"("tenantId", "employeeId", "date");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_status_module_idx" ON "ApprovalRequest"("tenantId", "status", "module");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_entityType_entityId_idx" ON "ApprovalRequest"("tenantId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "ApprovalStep_tenantId_approverEmployeeId_status_idx" ON "ApprovalStep"("tenantId", "approverEmployeeId", "status");

-- AddForeignKey
ALTER TABLE "EmployeePunchLocation" ADD CONSTRAINT "EmployeePunchLocation_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeePunchLocation" ADD CONSTRAINT "EmployeePunchLocation_geofenceId_fkey" FOREIGN KEY ("geofenceId") REFERENCES "Geofence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShiftPlan" ADD CONSTRAINT "EmployeeShiftPlan_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShiftPlan" ADD CONSTRAINT "EmployeeShiftPlan_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShiftPlan" ADD CONSTRAINT "EmployeeShiftPlan_rotationId_fkey" FOREIGN KEY ("rotationId") REFERENCES "ShiftRotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShiftPlan" ADD CONSTRAINT "EmployeeShiftPlan_weeklyOffPatternId_fkey" FOREIGN KEY ("weeklyOffPatternId") REFERENCES "WeeklyOffPattern"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalStep" ADD CONSTRAINT "ApprovalStep_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ApprovalRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
