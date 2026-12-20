-- CreateEnum
CREATE TYPE "PayrollSettlementStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "PayrollSettlement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "lastWorkingDay" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "PayrollSettlementStatus" NOT NULL DEFAULT 'DRAFT',
    "inputs" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB NOT NULL DEFAULT '{}',
    "netPaise" BIGINT NOT NULL DEFAULT 0,
    "recoverablePaise" BIGINT NOT NULL DEFAULT 0,
    "preparedById" TEXT,
    "preparedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidById" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidOn" DATE,
    "paymentRef" TEXT,
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayrollSettlement_tenantId_status_idx" ON "PayrollSettlement"("tenantId", "status");

-- CreateIndex
CREATE INDEX "PayrollSettlement_tenantId_employeeId_idx" ON "PayrollSettlement"("tenantId", "employeeId");
