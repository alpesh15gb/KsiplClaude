-- CreateEnum
CREATE TYPE "PfOption" AS ENUM ('CEILING', 'FULL_WAGES', 'FULL_WAGES_EMPLOYEE_ONLY', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "UnnamedAllowancesAs" AS ENUM ('WAGE', 'EXCLUSION');

-- CreateEnum
CREATE TYPE "EsiWageBasis" AS ENUM ('LABOUR_CODE_WAGES', 'GROSS');

-- CreateEnum
CREATE TYPE "PfWageBasis" AS ENUM ('CAPPED', 'FULL');

-- CreateEnum
CREATE TYPE "TransferStateRule" AS ENUM ('MONTH_END', 'MOST_DAYS');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "epsMember" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "higherPension" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "internationalWorker" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pfOption" "PfOption" NOT NULL DEFAULT 'CEILING',
ADD COLUMN     "vpfAmountPaise" BIGINT;

-- AlterTable
ALTER TABLE "EmployeeJob" ADD COLUMN     "workStateCode" TEXT;

-- CreateTable
CREATE TABLE "EsiCoverage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "covered" BOOLEAN NOT NULL,
    "periodStartWagesPaise" BIGINT,
    "decidedById" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EsiCoverage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollSetting" (
    "tenantId" TEXT NOT NULL,
    "unnamedAllowancesAs" "UnnamedAllowancesAs" NOT NULL DEFAULT 'WAGE',
    "includeGratuityInTotalFor50PctTest" BOOLEAN NOT NULL DEFAULT false,
    "esiWageBasis" "EsiWageBasis" NOT NULL DEFAULT 'LABOUR_CODE_WAGES',
    "dailyRateDivisor" INTEGER NOT NULL DEFAULT 26,
    "noticeRecoveryWithin50PctCap" BOOLEAN NOT NULL DEFAULT true,
    "pfWageBasis" "PfWageBasis" NOT NULL DEFAULT 'CAPPED',
    "pfEmployerOnFullWagesToo" BOOLEAN NOT NULL DEFAULT true,
    "transferStateRule" "TransferStateRule" NOT NULL DEFAULT 'MONTH_END',
    "esiCoverageFromPeriodStart" BOOLEAN NOT NULL DEFAULT true,
    "otherSettings" JSONB NOT NULL DEFAULT '{}',
    "parallelRunMonths" INTEGER NOT NULL DEFAULT 1,
    "confirmedByCaAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "PayrollSetting_pkey" PRIMARY KEY ("tenantId")
);

-- CreateIndex
CREATE UNIQUE INDEX "EsiCoverage_tenantId_employeeId_periodStart_key" ON "EsiCoverage"("tenantId", "employeeId", "periodStart");

-- AddForeignKey
ALTER TABLE "EsiCoverage" ADD CONSTRAINT "EsiCoverage_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
