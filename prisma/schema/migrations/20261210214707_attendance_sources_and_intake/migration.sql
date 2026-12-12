-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('BIOMETRIC', 'MOBILE', 'BOTH');

-- CreateEnum
CREATE TYPE "GeofenceOutsidePolicy" AS ENUM ('BLOCK', 'FLAG');

-- CreateEnum
CREATE TYPE "DeviceStatus" AS ENUM ('ONLINE', 'OFFLINE', 'UNKNOWN', 'RETIRED');

-- CreateEnum
CREATE TYPE "DeliveryOutcome" AS ENUM ('ACCEPTED', 'PARTIAL', 'REJECTED_AUTH', 'REJECTED_PARSE', 'REJECTED_DECRYPT', 'ERROR');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('WEBHOOK', 'API_CURSOR', 'API_DAILY', 'API_EMPLOYEE_DAY', 'MANUAL_IMPORT', 'MOBILE');

-- AlterTable
ALTER TABLE "Branch" ADD COLUMN     "attendanceSource" "AttendanceSource" NOT NULL DEFAULT 'BIOMETRIC',
ADD COLUMN     "geofenceOutside" "GeofenceOutsidePolicy" NOT NULL DEFAULT 'BLOCK',
ADD COLUMN     "selfieRequired" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "attendanceSource" "AttendanceSource";

-- AlterTable
ALTER TABLE "Tenant" ALTER COLUMN "managerScopeAllLevels" SET DEFAULT true;

-- CreateTable
CREATE TABLE "Geofence" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT,
    "projectId" TEXT,
    "name" TEXT NOT NULL,
    "lat" DECIMAL(9,6) NOT NULL,
    "lng" DECIMAL(9,6) NOT NULL,
    "radiusM" INTEGER NOT NULL DEFAULT 200,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "Geofence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobilePunchDetail" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rawPunchId" TEXT NOT NULL,
    "selfieDocumentId" TEXT,
    "lat" DECIMAL(9,6) NOT NULL,
    "lng" DECIMAL(9,6) NOT NULL,
    "accuracyM" INTEGER,
    "insideGeofence" BOOLEAN NOT NULL,
    "geofenceId" TEXT,
    "isMockLocation" BOOLEAN NOT NULL DEFAULT false,
    "clientAt" TIMESTAMPTZ(0) NOT NULL,
    "approvalRequestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MobilePunchDetail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiometricIntegration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Main',
    "provider" TEXT NOT NULL DEFAULT 'ebioserver',
    "baseUrl" TEXT NOT NULL,
    "apiUsername" TEXT NOT NULL,
    "apiPasswordEnc" TEXT NOT NULL,
    "webhookPathToken" TEXT NOT NULL,
    "webhookAesKeyEnc" TEXT,
    "webhookSuccessText" TEXT NOT NULL DEFAULT 'Success',
    "allowedSourceIps" TEXT[],
    "deviceTimezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "pollEnabled" BOOLEAN NOT NULL DEFAULT true,
    "pollIntervalMin" INTEGER NOT NULL DEFAULT 10,
    "backfillFrom" DATE,
    "apiDateFormat" TEXT NOT NULL DEFAULT 'yyyy-MM-dd',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "BiometricIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiometricLocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "branchId" TEXT,
    "syncedAt" TIMESTAMP(3),

    CONSTRAINT "BiometricLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiometricDevice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "name" TEXT,
    "locationId" TEXT,
    "direction" TEXT,
    "deviceType" TEXT,
    "timezone" TEXT,
    "isAttendanceDevice" BOOLEAN NOT NULL DEFAULT true,
    "lastPingAt" TIMESTAMP(3),
    "lastPunchAt" TIMESTAMP(3),
    "offlineSince" TIMESTAMP(3),
    "offlineAlertedAt" TIMESTAMP(3),
    "status" "DeviceStatus" NOT NULL DEFAULT 'UNKNOWN',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BiometricDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeBiometricIdentity" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "ebioCode" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "cardNumber" TEXT,
    "verificationType" INTEGER,
    "isDeviceAdmin" BOOLEAN NOT NULL DEFAULT false,
    "lastPushedAt" TIMESTAMP(3),
    "lastPushError" TEXT,

    CONSTRAINT "EmployeeBiometricIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "integrationId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remoteIp" TEXT,
    "encrypted" BOOLEAN NOT NULL,
    "bodyBytes" INTEGER NOT NULL,
    "rawBody" TEXT,
    "recordCount" INTEGER NOT NULL DEFAULT 0,
    "insertedCount" INTEGER NOT NULL DEFAULT 0,
    "duplicateCount" INTEGER NOT NULL DEFAULT 0,
    "outcome" "DeliveryOutcome" NOT NULL,
    "error" TEXT,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RawPunch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "source" "PunchSource" NOT NULL,
    "ebioCode" TEXT,
    "employeeId" TEXT,
    "deviceSerial" TEXT,
    "deviceId" TEXT,
    "deviceName" TEXT,
    "punchLocal" TIMESTAMP(0) NOT NULL,
    "punchUtc" TIMESTAMPTZ(0) NOT NULL,
    "downloadLocal" TIMESTAMP(0),
    "direction" TEXT,
    "deviceDirection" TEXT,
    "workCode" TEXT,
    "verificationType" TEXT,
    "gpsLat" DECIMAL(9,6),
    "gpsLng" DECIMAL(9,6),
    "ebioLogId" BIGINT,
    "isIllegal" BOOLEAN NOT NULL DEFAULT false,
    "flags" TEXT[],
    "payload" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveryId" TEXT,

    CONSTRAINT "RawPunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManualPunch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "punchLocal" TIMESTAMP(0) NOT NULL,
    "direction" TEXT NOT NULL,
    "regularisationRequestId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "ManualPunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PunchOverride" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rawPunchId" TEXT NOT NULL,
    "ignore" BOOLEAN NOT NULL DEFAULT true,
    "directionOverride" TEXT,
    "regularisationRequestId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "PunchOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncCursor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integrationId" TEXT,
    "kind" TEXT NOT NULL,
    "cursorValue" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SyncCursor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRunLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integrationId" TEXT,
    "kind" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "stats" JSONB,
    "error" TEXT,

    CONSTRAINT "SyncRunLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecomputeJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "attendanceDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceRecomputeJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Geofence_tenantId_branchId_idx" ON "Geofence"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "Geofence_tenantId_projectId_idx" ON "Geofence"("tenantId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "MobilePunchDetail_rawPunchId_key" ON "MobilePunchDetail"("rawPunchId");

-- CreateIndex
CREATE INDEX "MobilePunchDetail_tenantId_geofenceId_idx" ON "MobilePunchDetail"("tenantId", "geofenceId");

-- CreateIndex
CREATE UNIQUE INDEX "BiometricIntegration_webhookPathToken_key" ON "BiometricIntegration"("webhookPathToken");

-- CreateIndex
CREATE UNIQUE INDEX "BiometricIntegration_tenantId_name_key" ON "BiometricIntegration"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "BiometricLocation_tenantId_integrationId_code_key" ON "BiometricLocation"("tenantId", "integrationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "BiometricDevice_tenantId_serialNumber_key" ON "BiometricDevice"("tenantId", "serialNumber");

-- CreateIndex
CREATE INDEX "EmployeeBiometricIdentity_tenantId_employeeId_idx" ON "EmployeeBiometricIdentity"("tenantId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeBiometricIdentity_tenantId_ebioCode_validFrom_key" ON "EmployeeBiometricIdentity"("tenantId", "ebioCode", "validFrom");

-- CreateIndex
CREATE INDEX "WebhookDelivery_tenantId_receivedAt_idx" ON "WebhookDelivery"("tenantId", "receivedAt");

-- CreateIndex
CREATE INDEX "RawPunch_tenantId_employeeId_punchLocal_idx" ON "RawPunch"("tenantId", "employeeId", "punchLocal");

-- CreateIndex
CREATE INDEX "RawPunch_tenantId_ebioCode_punchLocal_idx" ON "RawPunch"("tenantId", "ebioCode", "punchLocal");

-- CreateIndex
CREATE INDEX "RawPunch_tenantId_ebioLogId_idx" ON "RawPunch"("tenantId", "ebioLogId");

-- CreateIndex
CREATE INDEX "RawPunch_tenantId_punchLocal_idx" ON "RawPunch"("tenantId", "punchLocal");

-- CreateIndex
CREATE UNIQUE INDEX "RawPunch_tenantId_dedupeKey_key" ON "RawPunch"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ManualPunch_tenantId_employeeId_punchLocal_idx" ON "ManualPunch"("tenantId", "employeeId", "punchLocal");

-- CreateIndex
CREATE UNIQUE INDEX "PunchOverride_rawPunchId_key" ON "PunchOverride"("rawPunchId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncCursor_tenantId_integrationId_kind_key" ON "SyncCursor"("tenantId", "integrationId", "kind");

-- CreateIndex
CREATE INDEX "SyncRunLog_tenantId_kind_startedAt_idx" ON "SyncRunLog"("tenantId", "kind", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecomputeJob_tenantId_employeeId_attendanceDate_key" ON "AttendanceRecomputeJob"("tenantId", "employeeId", "attendanceDate");

-- AddForeignKey
ALTER TABLE "Geofence" ADD CONSTRAINT "Geofence_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Geofence" ADD CONSTRAINT "Geofence_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiometricDevice" ADD CONSTRAINT "BiometricDevice_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "BiometricLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeBiometricIdentity" ADD CONSTRAINT "EmployeeBiometricIdentity_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
