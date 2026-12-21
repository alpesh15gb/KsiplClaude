-- CreateEnum
CREATE TYPE "MinimumWageMapKind" AS ENUM ('DESIGNATION', 'EMPLOYEE');

-- CreateTable
CREATE TABLE "MinimumWageRate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "zone" TEXT NOT NULL DEFAULT '',
    "skill" "ContractSkill" NOT NULL,
    "monthlyPaise" BIGINT NOT NULL,
    "dailyPaise" BIGINT,
    "effectiveFrom" DATE NOT NULL,
    "source" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MinimumWageRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MinimumWageSkillMap" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "MinimumWageMapKind" NOT NULL,
    "refId" TEXT NOT NULL,
    "skill" "ContractSkill" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MinimumWageSkillMap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MinimumWageBranchZone" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MinimumWageBranchZone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MinimumWageRate_tenantId_stateCode_idx" ON "MinimumWageRate"("tenantId", "stateCode");

-- CreateIndex
CREATE UNIQUE INDEX "MinimumWageRate_tenantId_stateCode_zone_skill_effectiveFrom_key" ON "MinimumWageRate"("tenantId", "stateCode", "zone", "skill", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "MinimumWageSkillMap_tenantId_kind_refId_key" ON "MinimumWageSkillMap"("tenantId", "kind", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "MinimumWageBranchZone_tenantId_branchId_key" ON "MinimumWageBranchZone"("tenantId", "branchId");

