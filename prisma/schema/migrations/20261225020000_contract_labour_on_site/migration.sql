-- Contract labour on site: machine codes for contract workers, and which muster days the machine filled.

-- AlterTable
ALTER TABLE "ContractWorker" ADD COLUMN "machineCode" TEXT;

-- AlterTable
ALTER TABLE "ContractAttendance" ADD COLUMN "machineDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateIndex
CREATE UNIQUE INDEX "ContractWorker_tenantId_machineCode_key" ON "ContractWorker"("tenantId", "machineCode");
