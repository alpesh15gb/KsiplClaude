-- CreateEnum
CREATE TYPE "PayrollComponentKind" AS ENUM ('EARNING', 'DEDUCTION', 'EMPLOYER', 'REIMBURSEMENT');

-- CreateEnum
CREATE TYPE "PayrollCalcType" AS ENUM ('PERCENT_OF_CTC', 'PERCENT_OF_COMPONENT', 'FIXED', 'BALANCING');

-- CreateEnum
CREATE TYPE "PayrollRevisionType" AS ENUM ('JOINING', 'ANNUAL', 'PROMOTION', 'CORRECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "PayrollSalaryStatus" AS ENUM ('ACTIVE', 'PENDING_APPROVAL', 'REJECTED');

-- CreateEnum
CREATE TYPE "PayrollRunType" AS ENUM ('REGULAR', 'OFF_CYCLE');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'ATTENDANCE_LOCKED', 'COMPUTED', 'IN_APPROVAL', 'APPROVED', 'PUBLISHED', 'PAID', 'LOCKED');

-- CreateEnum
CREATE TYPE "PayrollAttendanceSource" AS ENUM ('LEAVE', 'ATTENDANCE', 'MANUAL', 'IMPORT');

-- CreateEnum
CREATE TYPE "PayrollInputType" AS ENUM ('EARNING', 'DEDUCTION', 'REIMBURSEMENT', 'ARREAR');

-- CreateEnum
CREATE TYPE "PayrollPayAction" AS ENUM ('PAY', 'HOLD_PROCESSING', 'HOLD_PAYOUT', 'PAID_OUTSIDE');

-- CreateEnum
CREATE TYPE "PayrollArrearStatus" AS ENUM ('PENDING', 'INCLUDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayrollLoanKind" AS ENUM ('LOAN', 'ADVANCE');

-- CreateEnum
CREATE TYPE "PayrollLoanStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "PayrollTaxRegime" AS ENUM ('NEW', 'OLD');

-- CreateEnum
CREATE TYPE "PayrollDeclarationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'VERIFIED');

-- CreateEnum
CREATE TYPE "PayrollFilingStatus" AS ENUM ('GENERATED', 'FILED');

-- CreateTable
CREATE TABLE "AttendancePunchSelfie" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "uploadedByUserId" TEXT,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "capturedAt" TIMESTAMPTZ(0),
    "rawPunchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendancePunchSelfie_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollComponent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameInPayslip" TEXT NOT NULL,
    "kind" "PayrollComponentKind" NOT NULL,
    "labourCodeClass" TEXT NOT NULL DEFAULT 'WAGE',
    "prorate" BOOLEAN NOT NULL DEFAULT true,
    "partOfGross" BOOLEAN NOT NULL DEFAULT true,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "isStatutory" BOOLEAN NOT NULL DEFAULT false,
    "isCustom" BOOLEAN NOT NULL DEFAULT false,
    "payslipOrder" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSalaryTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollSalaryTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSalaryTemplateLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "componentCode" TEXT NOT NULL,
    "calcType" "PayrollCalcType" NOT NULL,
    "value" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "baseComponentCode" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PayrollSalaryTemplateLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollEmployeeSalary" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "templateId" TEXT,
    "annualCtcPaise" BIGINT NOT NULL,
    "monthlyGrossPaise" BIGINT NOT NULL,
    "revisionType" "PayrollRevisionType" NOT NULL DEFAULT 'JOINING',
    "reason" TEXT,
    "status" "PayrollSalaryStatus" NOT NULL DEFAULT 'ACTIVE',
    "approvalRequestId" TEXT,
    "changePct" DECIMAL(8,2),
    "createdById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollEmployeeSalary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollEmployeeSalaryLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "salaryId" TEXT NOT NULL,
    "componentCode" TEXT NOT NULL,
    "monthlyPaise" BIGINT NOT NULL,

    CONSTRAINT "PayrollEmployeeSalaryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "runType" "PayrollRunType" NOT NULL DEFAULT 'REGULAR',
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "isParallel" BOOLEAN NOT NULL DEFAULT false,
    "payDate" DATE,
    "attendanceLockedAt" TIMESTAMP(3),
    "attendanceLockedBy" TEXT,
    "computedAt" TIMESTAMP(3),
    "computedBy" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedBy" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "approvalRequestId" TEXT,
    "paymentRef" TEXT,
    "note" TEXT,
    "totals" JSONB NOT NULL DEFAULT '{}',
    "stepLog" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollAttendanceEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "lopDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "lopReversalDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "overtimeHours" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "daysWorked" DECIMAL(6,2),
    "source" "PayrollAttendanceSource" NOT NULL DEFAULT 'LEAVE',
    "note" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollAttendanceEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollInput" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "PayrollInputType" NOT NULL,
    "componentCode" TEXT NOT NULL,
    "label" TEXT,
    "amountPaise" BIGINT NOT NULL,
    "note" TEXT,
    "sourceRef" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollInput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollResult" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "department" TEXT,
    "branch" TEXT,
    "stateCode" TEXT,
    "legalEntityId" TEXT,
    "grossPaise" BIGINT NOT NULL,
    "deductionsPaise" BIGINT NOT NULL,
    "netPaise" BIGINT NOT NULL,
    "employerCostPaise" BIGINT NOT NULL,
    "pfEePaise" BIGINT NOT NULL DEFAULT 0,
    "esiEePaise" BIGINT NOT NULL DEFAULT 0,
    "ptPaise" BIGINT NOT NULL DEFAULT 0,
    "tdsPaise" BIGINT NOT NULL DEFAULT 0,
    "lwfEePaise" BIGINT NOT NULL DEFAULT 0,
    "carryForward" JSONB NOT NULL DEFAULT '[]',
    "paidDays" DECIMAL(6,2) NOT NULL,
    "lopDays" DECIMAL(6,2) NOT NULL,
    "payAction" "PayrollPayAction" NOT NULL DEFAULT 'PAY',
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dismissedFlags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "result" JSONB NOT NULL,
    "input" JSONB NOT NULL,
    "payslipVersion" INTEGER NOT NULL DEFAULT 1,
    "firstViewedAt" TIMESTAMP(3),
    "note" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollBankFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "recordCount" INTEGER NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "excluded" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "PayrollBankFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollArrear" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "salaryId" TEXT NOT NULL,
    "fromMonth" TEXT NOT NULL,
    "toMonth" TEXT NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "detail" JSONB NOT NULL,
    "status" "PayrollArrearStatus" NOT NULL DEFAULT 'PENDING',
    "runId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollArrear_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollParallelEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "grossPaise" BIGINT NOT NULL,
    "netPaise" BIGINT NOT NULL,
    "pfEePaise" BIGINT NOT NULL DEFAULT 0,
    "esiEePaise" BIGINT NOT NULL DEFAULT 0,
    "ptPaise" BIGINT NOT NULL DEFAULT 0,
    "tdsPaise" BIGINT NOT NULL DEFAULT 0,
    "importedById" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollParallelEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollOpeningYtd" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "throughMonth" TEXT NOT NULL,
    "taxableGrossPaise" BIGINT NOT NULL DEFAULT 0,
    "tdsPaise" BIGINT NOT NULL DEFAULT 0,
    "ptPaise" BIGINT NOT NULL DEFAULT 0,
    "pfEePaise" BIGINT NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollOpeningYtd_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollTaxDeclaration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "fiscalYear" TEXT NOT NULL,
    "regime" "PayrollTaxRegime" NOT NULL DEFAULT 'NEW',
    "items" JSONB NOT NULL DEFAULT '[]',
    "rentMonthly" BIGINT NOT NULL DEFAULT 0,
    "metro" BOOLEAN NOT NULL DEFAULT false,
    "status" "PayrollDeclarationStatus" NOT NULL DEFAULT 'DRAFT',
    "submittedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "verifiedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollTaxDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLoan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "PayrollLoanKind" NOT NULL DEFAULT 'LOAN',
    "principalPaise" BIGINT NOT NULL,
    "emiPaise" BIGINT NOT NULL,
    "balancePaise" BIGINT NOT NULL,
    "startMonth" TEXT NOT NULL,
    "status" "PayrollLoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollFiling" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL DEFAULT '',
    "status" "PayrollFilingStatus" NOT NULL DEFAULT 'GENERATED',
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "filedAt" TIMESTAMP(3),
    "filedById" TEXT,
    "reference" TEXT,

    CONSTRAINT "PayrollFiling_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePunchSelfie_rawPunchId_key" ON "AttendancePunchSelfie"("rawPunchId");

-- CreateIndex
CREATE INDEX "AttendancePunchSelfie_tenantId_employeeId_createdAt_idx" ON "AttendancePunchSelfie"("tenantId", "employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "PayrollComponent_tenantId_active_idx" ON "PayrollComponent"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollComponent_tenantId_code_key" ON "PayrollComponent"("tenantId", "code");

-- CreateIndex
CREATE INDEX "PayrollSalaryTemplate_tenantId_active_idx" ON "PayrollSalaryTemplate"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollSalaryTemplate_tenantId_name_key" ON "PayrollSalaryTemplate"("tenantId", "name");

-- CreateIndex
CREATE INDEX "PayrollSalaryTemplateLine_tenantId_templateId_idx" ON "PayrollSalaryTemplateLine"("tenantId", "templateId");

-- CreateIndex
CREATE INDEX "PayrollEmployeeSalary_tenantId_employeeId_effectiveFrom_idx" ON "PayrollEmployeeSalary"("tenantId", "employeeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "PayrollEmployeeSalary_tenantId_status_idx" ON "PayrollEmployeeSalary"("tenantId", "status");

-- CreateIndex
CREATE INDEX "PayrollEmployeeSalaryLine_tenantId_salaryId_idx" ON "PayrollEmployeeSalaryLine"("tenantId", "salaryId");

-- CreateIndex
CREATE INDEX "PayrollRun_tenantId_status_idx" ON "PayrollRun"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_tenantId_month_runType_key" ON "PayrollRun"("tenantId", "month", "runType");

-- CreateIndex
CREATE INDEX "PayrollAttendanceEntry_tenantId_runId_idx" ON "PayrollAttendanceEntry"("tenantId", "runId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollAttendanceEntry_runId_employeeId_key" ON "PayrollAttendanceEntry"("runId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollInput_tenantId_runId_employeeId_idx" ON "PayrollInput"("tenantId", "runId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollResult_tenantId_employeeId_idx" ON "PayrollResult"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollResult_tenantId_runId_idx" ON "PayrollResult"("tenantId", "runId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollResult_runId_employeeId_key" ON "PayrollResult"("runId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollBankFile_tenantId_runId_idx" ON "PayrollBankFile"("tenantId", "runId");

-- CreateIndex
CREATE INDEX "PayrollArrear_tenantId_employeeId_idx" ON "PayrollArrear"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollArrear_tenantId_status_idx" ON "PayrollArrear"("tenantId", "status");

-- CreateIndex
CREATE INDEX "PayrollParallelEntry_tenantId_runId_idx" ON "PayrollParallelEntry"("tenantId", "runId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollParallelEntry_runId_employeeId_key" ON "PayrollParallelEntry"("runId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollOpeningYtd_tenantId_employeeId_fiscalYear_key" ON "PayrollOpeningYtd"("tenantId", "employeeId", "fiscalYear");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollTaxDeclaration_tenantId_employeeId_fiscalYear_key" ON "PayrollTaxDeclaration"("tenantId", "employeeId", "fiscalYear");

-- CreateIndex
CREATE INDEX "PayrollLoan_tenantId_employeeId_status_idx" ON "PayrollLoan"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollFiling_tenantId_month_kind_stateCode_key" ON "PayrollFiling"("tenantId", "month", "kind", "stateCode");

-- AddForeignKey
ALTER TABLE "PayrollSalaryTemplateLine" ADD CONSTRAINT "PayrollSalaryTemplateLine_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "PayrollSalaryTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollEmployeeSalaryLine" ADD CONSTRAINT "PayrollEmployeeSalaryLine_salaryId_fkey" FOREIGN KEY ("salaryId") REFERENCES "PayrollEmployeeSalary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollAttendanceEntry" ADD CONSTRAINT "PayrollAttendanceEntry_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollInput" ADD CONSTRAINT "PayrollInput_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollResult" ADD CONSTRAINT "PayrollResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollBankFile" ADD CONSTRAINT "PayrollBankFile_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollParallelEntry" ADD CONSTRAINT "PayrollParallelEntry_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

