-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('TRAVEL', 'LOCAL_CONVEYANCE', 'FOOD', 'LODGING', 'FUEL', 'SITE_PURCHASE', 'LABOUR_PAYMENT', 'TRANSPORT', 'PHONE', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseClaimStatus" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED', 'PAID');

-- CreateEnum
CREATE TYPE "ExpensePaidVia" AS ENUM ('PAYROLL', 'SITE_CASH', 'OUTSIDE');

-- CreateEnum
CREATE TYPE "AdvanceKind" AS ENUM ('SALARY_ADVANCE', 'SITE_CASH');

-- CreateEnum
CREATE TYPE "AdvanceStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PAID', 'CLOSED');

-- CreateTable
CREATE TABLE "ExpenseClaim" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "projectId" TEXT,
    "category" "ExpenseCategory" NOT NULL,
    "spentOn" DATE NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "description" TEXT NOT NULL,
    "receiptName" TEXT,
    "receiptMime" TEXT,
    "receiptSize" INTEGER,
    "receiptEnc" BYTEA,
    "advanceId" TEXT,
    "status" "ExpenseClaimStatus" NOT NULL DEFAULT 'SUBMITTED',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "paidVia" "ExpensePaidVia",
    "paidMonth" TEXT,
    "payrollInputId" TEXT,
    "paidRef" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeAdvance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "AdvanceKind" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "months" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT NOT NULL,
    "projectId" TEXT,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'REQUESTED',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "paidOn" DATE,
    "paidRef" TEXT,
    "loanId" TEXT,
    "closedAt" TIMESTAMP(3),
    "settlement" JSONB,
    "payrollInputId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExpenseClaim_tenantId_employeeId_status_idx" ON "ExpenseClaim"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE INDEX "ExpenseClaim_tenantId_status_spentOn_idx" ON "ExpenseClaim"("tenantId", "status", "spentOn");

-- CreateIndex
CREATE INDEX "ExpenseClaim_tenantId_advanceId_idx" ON "ExpenseClaim"("tenantId", "advanceId");

-- CreateIndex
CREATE INDEX "EmployeeAdvance_tenantId_employeeId_status_idx" ON "EmployeeAdvance"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE INDEX "EmployeeAdvance_tenantId_status_idx" ON "EmployeeAdvance"("tenantId", "status");

