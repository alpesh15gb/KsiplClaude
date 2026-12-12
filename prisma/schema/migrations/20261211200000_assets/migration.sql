-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_STOCK', 'ISSUED', 'IN_REPAIR', 'LOST', 'RETIRED');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('NEW', 'GOOD', 'FAIR', 'DAMAGED', 'NOT_WORKING');

-- CreateEnum
CREATE TYPE "AssetEventType" AS ENUM ('ADDED', 'EDITED', 'ISSUED', 'RETURNED', 'SENT_TO_REPAIR', 'BACK_FROM_REPAIR', 'MARKED_LOST', 'FOUND', 'RETIRED');

-- CreateEnum
CREATE TYPE "AssetRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'FULFILLED');

-- CreateTable
CREATE TABLE "AssetCategory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT 'box',
    "description" TEXT,
    "usefulLifeMonths" INTEGER,
    "requestable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Asset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serialNumber" TEXT,
    "make" TEXT,
    "model" TEXT,
    "purchaseDate" DATE,
    "purchaseCostPaise" INTEGER,
    "warrantyEnd" DATE,
    "condition" "AssetCondition" NOT NULL DEFAULT 'GOOD',
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_STOCK',
    "branchId" TEXT,
    "locationNote" TEXT,
    "notes" TEXT,
    "holderEmployeeId" TEXT,
    "retiredAt" TIMESTAMP(3),
    "retiredReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedByUserId" TEXT,
    "conditionAtIssue" "AssetCondition" NOT NULL,
    "issueNote" TEXT,
    "expectedReturn" DATE,
    "requestId" TEXT,
    "returnedAt" TIMESTAMP(3),
    "returnedByUserId" TEXT,
    "conditionAtReturn" "AssetCondition",
    "returnNote" TEXT,

    CONSTRAINT "AssetAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "AssetEventType" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byUserId" TEXT,
    "employeeId" TEXT,
    "note" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "AssetEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "reasonKind" TEXT NOT NULL DEFAULT 'OTHER',
    "reason" TEXT NOT NULL,
    "neededBy" DATE,
    "status" "AssetRequestStatus" NOT NULL DEFAULT 'PENDING',
    "approvalRequestId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionComment" TEXT,
    "fulfilledAssetId" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "fulfilledByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AssetCategory_tenantId_isActive_idx" ON "AssetCategory"("tenantId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AssetCategory_tenantId_code_key" ON "AssetCategory"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "AssetCategory_tenantId_name_key" ON "AssetCategory"("tenantId", "name");

-- CreateIndex
CREATE INDEX "Asset_tenantId_status_idx" ON "Asset"("tenantId", "status");

-- CreateIndex
CREATE INDEX "Asset_tenantId_categoryId_idx" ON "Asset"("tenantId", "categoryId");

-- CreateIndex
CREATE INDEX "Asset_tenantId_holderEmployeeId_idx" ON "Asset"("tenantId", "holderEmployeeId");

-- CreateIndex
CREATE INDEX "Asset_tenantId_branchId_idx" ON "Asset"("tenantId", "branchId");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_tenantId_tag_key" ON "Asset"("tenantId", "tag");

-- CreateIndex
CREATE INDEX "AssetAssignment_tenantId_employeeId_returnedAt_idx" ON "AssetAssignment"("tenantId", "employeeId", "returnedAt");

-- CreateIndex
CREATE INDEX "AssetAssignment_tenantId_assetId_issuedAt_idx" ON "AssetAssignment"("tenantId", "assetId", "issuedAt");

-- CreateIndex
CREATE INDEX "AssetEvent_tenantId_assetId_at_idx" ON "AssetEvent"("tenantId", "assetId", "at");

-- CreateIndex
CREATE INDEX "AssetEvent_tenantId_employeeId_idx" ON "AssetEvent"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "AssetRequest_tenantId_employeeId_status_idx" ON "AssetRequest"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE INDEX "AssetRequest_tenantId_status_idx" ON "AssetRequest"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AssetCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetAssignment" ADD CONSTRAINT "AssetAssignment_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetEvent" ADD CONSTRAINT "AssetEvent_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetRequest" ADD CONSTRAINT "AssetRequest_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "AssetCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

