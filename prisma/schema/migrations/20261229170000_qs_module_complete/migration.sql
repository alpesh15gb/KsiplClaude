-- AlterTable
ALTER TABLE "QsItem" ADD COLUMN     "stageSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "workOrderId" TEXT;

-- CreateTable
CREATE TABLE "QsActionPoint" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "ownerEmployeeId" TEXT,
    "dueDate" DATE,
    "doneAt" TIMESTAMP(3),
    "doneByEmployeeId" TEXT,
    "doneEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QsActionPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QsAttachment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "dataEnc" BYTEA NOT NULL,
    "note" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedByEmployeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "QsAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QsPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "weekStart" DATE NOT NULL,
    "projectId" TEXT,
    "kind" "QsWorkKind" NOT NULL,
    "itemId" TEXT,
    "title" TEXT,
    "targetStage" TEXT,
    "plannedMinutes" INTEGER,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QsPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QsActionPoint_tenantId_ownerEmployeeId_doneAt_idx" ON "QsActionPoint"("tenantId", "ownerEmployeeId", "doneAt");

-- CreateIndex
CREATE INDEX "QsActionPoint_itemId_idx" ON "QsActionPoint"("itemId");

-- CreateIndex
CREATE INDEX "QsAttachment_itemId_deletedAt_idx" ON "QsAttachment"("itemId", "deletedAt");

-- CreateIndex
CREATE INDEX "QsPlan_tenantId_weekStart_employeeId_idx" ON "QsPlan"("tenantId", "weekStart", "employeeId");

-- CreateIndex
CREATE INDEX "QsPlan_itemId_idx" ON "QsPlan"("itemId");

-- CreateIndex
CREATE INDEX "QsItem_tenantId_workOrderId_idx" ON "QsItem"("tenantId", "workOrderId");

-- AddForeignKey
ALTER TABLE "QsItem" ADD CONSTRAINT "QsItem_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "QsItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QsActionPoint" ADD CONSTRAINT "QsActionPoint_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "QsItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QsAttachment" ADD CONSTRAINT "QsAttachment_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "QsItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QsPlan" ADD CONSTRAINT "QsPlan_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "QsItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Existing items: time at the current stage starts from their last change.
UPDATE "QsItem" SET "stageSince" = "updatedAt";
