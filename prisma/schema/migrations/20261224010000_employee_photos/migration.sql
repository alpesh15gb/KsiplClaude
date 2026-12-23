-- CreateEnum
CREATE TYPE "EmployeePhotoSource" AS ENUM ('UPLOAD', 'BULK', 'SELFIE');

-- CreateTable
CREATE TABLE "EmployeePhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "source" "EmployeePhotoSource" NOT NULL DEFAULT 'UPLOAD',
    "selfieId" TEXT,
    "uploadedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeePhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmployeePhoto_employeeId_key" ON "EmployeePhoto"("employeeId");

-- CreateIndex
CREATE INDEX "EmployeePhoto_tenantId_idx" ON "EmployeePhoto"("tenantId");

