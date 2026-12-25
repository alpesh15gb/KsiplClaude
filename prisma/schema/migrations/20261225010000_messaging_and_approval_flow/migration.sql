-- Messages & alerts (SMS, WhatsApp, phone push) and the approval reminder/escalation job.

-- CreateEnum
CREATE TYPE "SmsProvider" AS ENUM ('NONE', 'MSG91', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "WhatsappProvider" AS ENUM ('NONE', 'META_CLOUD', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "DeliveryChannel" AS ENUM ('SMS', 'WHATSAPP', 'PUSH');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "MessagingSettings" (
    "tenantId" TEXT NOT NULL,
    "smsProvider" "SmsProvider" NOT NULL DEFAULT 'NONE',
    "msg91AuthKeyEnc" TEXT,
    "msg91SenderId" TEXT,
    "msg91OtpTemplateId" TEXT,
    "msg91OtpVar" TEXT NOT NULL DEFAULT 'otp',
    "msg91AlertTemplateId" TEXT,
    "msg91AlertVar" TEXT NOT NULL DEFAULT 'message',
    "whatsappProvider" "WhatsappProvider" NOT NULL DEFAULT 'NONE',
    "waPhoneNumberId" TEXT,
    "waAccessTokenEnc" TEXT,
    "waAlertTemplate" TEXT,
    "waTemplateLang" TEXT NOT NULL DEFAULT 'en',
    "webhookUrl" TEXT,
    "webhookSecretEnc" TEXT,
    "pushEnabled" BOOLEAN NOT NULL DEFAULT true,
    "smsAlerts" BOOLEAN NOT NULL DEFAULT false,
    "whatsappAlerts" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "MessagingSettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "employeeId" TEXT,
    "token" TEXT NOT NULL,
    "platform" TEXT,
    "deviceName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "notificationId" TEXT,
    "recipientEmployeeId" TEXT NOT NULL,
    "channel" "DeliveryChannel" NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentTo" TEXT,
    "providerRef" TEXT,
    "error" TEXT,
    "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_token_key" ON "PushDevice"("token");

-- CreateIndex
CREATE INDEX "PushDevice_tenantId_employeeId_idx" ON "PushDevice"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_notBefore_idx" ON "NotificationDelivery"("status", "notBefore");

-- CreateIndex
CREATE INDEX "NotificationDelivery_tenantId_createdAt_idx" ON "NotificationDelivery"("tenantId", "createdAt");

-- AlterTable
ALTER TABLE "ApprovalStep" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "notifiedAt" TIMESTAMP(3);

-- Steps already waiting were announced in the bell when they were made, so the new
-- job should not announce them again. Their reminder clock starts from this deploy.
UPDATE "ApprovalStep" SET "notifiedAt" = CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "ApprovalStep_status_notifiedAt_idx" ON "ApprovalStep"("status", "notifiedAt");

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN "approvalReminderHours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN "approvalEscalateHours" INTEGER NOT NULL DEFAULT 48;
