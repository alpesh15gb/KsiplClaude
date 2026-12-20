-- CreateEnum
CREATE TYPE "ContractorStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ContractWorkerStatus" AS ENUM ('ACTIVE', 'LEFT');

-- CreateEnum
CREATE TYPE "ContractSkill" AS ENUM ('UNSKILLED', 'SEMI_SKILLED', 'SKILLED', 'HIGHLY_SKILLED');

-- CreateEnum
CREATE TYPE "ContractWageSheetStatus" AS ENUM ('DRAFT', 'VERIFIED');

-- CreateTable
CREATE TABLE "Contractor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "address" TEXT,
    "pan" TEXT,
    "gstin" TEXT,
    "pfCode" TEXT,
    "esiCode" TEXT,
    "licenceNumber" TEXT,
    "licenceValidTo" DATE,
    "licenceMaxWorkers" INTEGER,
    "workOrderRef" TEXT,
    "status" "ContractorStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contractor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractWorker" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "fatherName" TEXT,
    "gender" "Gender",
    "dateOfBirth" DATE,
    "mobile" TEXT,
    "aadhaarLast4" TEXT,
    "uan" TEXT,
    "esicIp" TEXT,
    "skill" "ContractSkill" NOT NULL DEFAULT 'UNSKILLED',
    "trade" TEXT,
    "dailyWagePaise" BIGINT NOT NULL,
    "projectId" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "status" "ContractWorkerStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractWorker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractAttendance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "days" TEXT[],
    "otHours" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractAttendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractWageSheet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" "ContractWageSheetStatus" NOT NULL DEFAULT 'DRAFT',
    "snapshot" JSONB NOT NULL DEFAULT '{}',
    "wagesPaidOn" DATE,
    "pfChallanRef" TEXT,
    "esiChallanRef" TEXT,
    "note" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractWageSheet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Contractor_tenantId_status_idx" ON "Contractor"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Contractor_tenantId_name_key" ON "Contractor"("tenantId", "name");

-- CreateIndex
CREATE INDEX "ContractWorker_tenantId_contractorId_status_idx" ON "ContractWorker"("tenantId", "contractorId", "status");

-- CreateIndex
CREATE INDEX "ContractWorker_tenantId_projectId_idx" ON "ContractWorker"("tenantId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractWorker_tenantId_code_key" ON "ContractWorker"("tenantId", "code");

-- CreateIndex
CREATE INDEX "ContractAttendance_tenantId_month_idx" ON "ContractAttendance"("tenantId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "ContractAttendance_workerId_month_key" ON "ContractAttendance"("workerId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "ContractWageSheet_tenantId_contractorId_month_key" ON "ContractWageSheet"("tenantId", "contractorId", "month");

-- AddForeignKey
ALTER TABLE "ContractWorker" ADD CONSTRAINT "ContractWorker_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractAttendance" ADD CONSTRAINT "ContractAttendance_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "ContractWorker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractWageSheet" ADD CONSTRAINT "ContractWageSheet_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "Contractor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

