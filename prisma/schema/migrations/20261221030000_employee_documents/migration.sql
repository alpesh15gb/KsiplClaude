-- CreateEnum
CREATE TYPE "EmployeeDocumentType" AS ENUM ('AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENCE', 'VOTER_ID', 'PHOTO', 'EDUCATION', 'EXPERIENCE', 'OFFER_LETTER', 'APPOINTMENT_LETTER', 'RELIEVING_LETTER', 'BANK_PROOF', 'MEDICAL_FITNESS', 'POLICE_VERIFICATION', 'TRADE_LICENCE', 'SAFETY_TRAINING', 'VISA_WORK_PERMIT', 'OTHER');

-- CreateEnum
CREATE TYPE "EmployeeDocumentStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "EmployeeDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "EmployeeDocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "numberLast4" TEXT,
    "issuedOn" DATE,
    "expiresOn" DATE,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "dataEnc" BYTEA NOT NULL,
    "status" "EmployeeDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "rejectReason" TEXT,
    "note" TEXT,
    "uploadedById" TEXT NOT NULL,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "remindedStage" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeDocument_tenantId_employeeId_idx" ON "EmployeeDocument"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "EmployeeDocument_tenantId_expiresOn_idx" ON "EmployeeDocument"("tenantId", "expiresOn");

-- CreateIndex
CREATE INDEX "EmployeeDocument_tenantId_status_idx" ON "EmployeeDocument"("tenantId", "status");

