-- CreateEnum
CREATE TYPE "AttendanceConnectionMode" AS ENUM ('DIRECT', 'RELAY');

-- CreateEnum
CREATE TYPE "AttendanceDayStatus" AS ENUM ('PRESENT', 'HALF_DAY', 'ABSENT', 'MISSED_PUNCH', 'WEEKLY_OFF', 'HOLIDAY', 'WEEKLY_OFF_WORKED', 'HOLIDAY_WORKED', 'ON_LEAVE', 'ON_DUTY', 'WORK_FROM_HOME', 'NOT_JOINED', 'SEPARATED');

-- CreateEnum
CREATE TYPE "AttendanceRegularisationKind" AS ENUM ('FIX_PUNCH', 'ON_DUTY', 'WFH', 'EXEMPT', 'MARK_STATUS');

-- CreateEnum
CREATE TYPE "AttendanceRegularisationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AttendancePeriodStatus" AS ENUM ('LOCKED', 'REOPENED');

-- CreateEnum
CREATE TYPE "AttendanceMockLocationAction" AS ENUM ('REFUSE_AND_ALERT', 'RECORD_FOR_APPROVAL');

-- CreateEnum
CREATE TYPE "AttendanceAlertKind" AS ENUM ('MOCK_LOCATION', 'DEVICE_OFFLINE', 'RELAY_SILENT', 'WEBHOOK_REJECTED', 'LOCKED_PERIOD_PUNCH', 'OTHER');

-- CreateEnum
CREATE TYPE "LeaveCategory" AS ENUM ('CASUAL', 'SICK', 'EARNED', 'COMP_OFF', 'LOP', 'MATERNITY', 'PATERNITY', 'BEREAVEMENT', 'MARRIAGE', 'OPTIONAL_HOLIDAY', 'OTHER');

-- CreateEnum
CREATE TYPE "LeaveAccrualMethod" AS ENUM ('YEARLY_UPFRONT', 'MONTHLY', 'QUARTERLY', 'PER_DAYS_WORKED', 'ON_EVENT', 'NONE');

-- CreateEnum
CREATE TYPE "LeavePolicyStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "LeaveLedgerType" AS ENUM ('OPENING', 'ACCRUAL', 'DEBIT', 'REVERSAL', 'CARRY_FORWARD', 'LAPSE', 'ENCASH', 'ADJUSTMENT', 'COMP_OFF_CREDIT', 'COMP_OFF_EXPIRY', 'EXIT_RECOVERY');

-- CreateEnum
CREATE TYPE "LeaveRequestKind" AS ENUM ('APPLY', 'CANCEL');

-- CreateEnum
CREATE TYPE "LeavePortion" AS ENUM ('FULL', 'FIRST_HALF', 'SECOND_HALF');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'CANCELLED', 'PARTIALLY_CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveDayStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveEncashReason" AS ENUM ('YEAR_END', 'EXIT', 'ON_REQUEST');

-- CreateEnum
CREATE TYPE "LeaveEncashStatus" AS ENUM ('PROPOSED', 'POSTED', 'PAID', 'REVERSED');

-- CreateEnum
CREATE TYPE "LeaveYearEndStatus" AS ENUM ('PREVIEW', 'CLOSED', 'REVERSED');

-- CreateEnum
CREATE TYPE "HolidayCalendarStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "HolidayType" AS ENUM ('NATIONAL', 'STATE', 'FESTIVAL', 'COMPANY', 'OPTIONAL');

-- CreateEnum
CREATE TYPE "HolidaySubstituteRule" AS ENUM ('NONE', 'COMP_OFF', 'NEXT_WORKING_DAY');

-- CreateEnum
CREATE TYPE "OptionalHolidayChoiceStatus" AS ENUM ('PICKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CompOffStatus" AS ENUM ('PENDING', 'CREDITED', 'REJECTED', 'PARTLY_USED', 'USED', 'EXPIRED', 'REVERSED');

-- CreateEnum
CREATE TYPE "TaskOrigin" AS ENUM ('ASSIGNED', 'PERSONAL', 'PROPOSED', 'RECURRING', 'IMPORTED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'VERIFIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskBlockedReason" AS ENUM ('WAITING_MATERIAL', 'WAITING_DRAWING', 'WAITING_CLIENT', 'SITE_NOT_ACCESSIBLE', 'NEED_HELP', 'OTHER');

-- CreateEnum
CREATE TYPE "TaskCancelReason" AS ENUM ('NOT_NEEDED', 'DUPLICATE', 'WRONG_PERSON', 'MISSED', 'OTHER');

-- CreateEnum
CREATE TYPE "TaskProposalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TaskHistoryEvent" AS ENUM ('CREATED', 'STATUS_CHANGED', 'REASSIGNED', 'DUE_CHANGED', 'CARRIED_FORWARD', 'EDITED', 'VERIFIED', 'REOPENED', 'CANCELLED', 'RESTORED', 'PROPOSAL_APPROVED', 'PROPOSAL_REJECTED');

-- CreateEnum
CREATE TYPE "TaskCommentKind" AS ENUM ('COMMENT', 'PROOF_NOTE', 'BLOCK_NOTE', 'REOPEN_NOTE');

-- CreateEnum
CREATE TYPE "TaskAttachmentPurpose" AS ENUM ('REFERENCE', 'PROOF');

-- CreateEnum
CREATE TYPE "TaskTemplateScope" AS ENUM ('PERSONAL', 'DEPARTMENT', 'COMPANY');

-- CreateEnum
CREATE TYPE "RecurrenceFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "RecurrenceOnLeave" AS ENUM ('SKIP_NOTIFY', 'ASSIGN_BACKUP', 'CREATE_ANYWAY');

-- CreateEnum
CREATE TYPE "RecurrenceIfPreviousOpen" AS ENUM ('KEEP_OPEN', 'MARK_MISSED');

-- CreateEnum
CREATE TYPE "TaskVerificationMode" AS ENUM ('OFF', 'OPTIONAL', 'REQUIRED');

-- CreateEnum
CREATE TYPE "TaskSummaryKind" AS ENUM ('MANAGER_EOD', 'MD_DAILY', 'MD_WEEKLY');

-- CreateEnum
CREATE TYPE "TimesheetMode" AS ENUM ('OFF', 'TASK', 'DAILY_SUMMARY', 'SITE');

-- CreateEnum
CREATE TYPE "TimesheetPeriod" AS ENUM ('WEEKLY', 'DAILY');

-- CreateEnum
CREATE TYPE "TimesheetStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "TimesheetEntrySource" AS ENUM ('MANUAL', 'TASK_DONE', 'SUGGESTED', 'COPIED', 'TEAM_ENTRY', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "BiometricIntegration" ADD COLUMN     "connectionMode" "AttendanceConnectionMode" NOT NULL DEFAULT 'RELAY',
ADD COLUMN     "lastManualSyncAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AttendanceDay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "attendanceDate" DATE NOT NULL,
    "shiftId" TEXT,
    "shiftSource" TEXT NOT NULL DEFAULT 'NONE',
    "dayType" TEXT NOT NULL DEFAULT 'WORKING',
    "status" "AttendanceDayStatus" NOT NULL,
    "firstHalfStatus" "AttendanceDayStatus",
    "secondHalfStatus" "AttendanceDayStatus",
    "statusCode" TEXT NOT NULL,
    "payableValue" DECIMAL(6,2) NOT NULL,
    "lopValue" DECIMAL(6,2) NOT NULL,
    "firstInLocal" TIMESTAMP(0),
    "lastOutLocal" TIMESTAMP(0),
    "firstInSource" TEXT,
    "lastOutSource" TEXT,
    "punchCount" INTEGER NOT NULL DEFAULT 0,
    "workedMinutes" INTEGER NOT NULL DEFAULT 0,
    "workedMinutesGross" INTEGER NOT NULL DEFAULT 0,
    "workedMinutesEffective" INTEGER NOT NULL DEFAULT 0,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "lateInMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyOutMinutes" INTEGER NOT NULL DEFAULT 0,
    "otMinutes" INTEGER NOT NULL DEFAULT 0,
    "otKind" TEXT,
    "otApprovedMinutes" INTEGER,
    "compOffDays" DECIMAL(4,2) NOT NULL DEFAULT 0,
    "isLate" BOOLEAN NOT NULL DEFAULT false,
    "isVeryLate" BOOLEAN NOT NULL DEFAULT false,
    "isEarlyOut" BOOLEAN NOT NULL DEFAULT false,
    "isMissedPunch" BOOLEAN NOT NULL DEFAULT false,
    "isRegularised" BOOLEAN NOT NULL DEFAULT false,
    "isSandwich" BOOLEAN NOT NULL DEFAULT false,
    "isInProgress" BOOLEAN NOT NULL DEFAULT false,
    "leaveRequestId" TEXT,
    "leaveTypeCode" TEXT,
    "holidayId" TEXT,
    "markedByUserId" TEXT,
    "remarks" TEXT[],
    "policyId" TEXT NOT NULL DEFAULT '__default__',
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRegularisation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "AttendanceRegularisationKind" NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "halfDay" TEXT NOT NULL DEFAULT 'FULL',
    "requestedInLocal" TIMESTAMP(0),
    "requestedOutLocal" TIMESTAMP(0),
    "requestedStatus" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'EMPLOYEE',
    "status" "AttendanceRegularisationStatus" NOT NULL DEFAULT 'PENDING',
    "approvalRequestId" TEXT,
    "raisedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "decisionComment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRegularisation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePeriodLock" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "AttendancePeriodStatus" NOT NULL DEFAULT 'LOCKED',
    "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedById" TEXT,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenReason" TEXT,
    "employees" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AttendancePeriodLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePayrollSummary" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lockId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "daysInPeriod" INTEGER NOT NULL,
    "payableDays" DECIMAL(6,2) NOT NULL,
    "lopDays" DECIMAL(6,2) NOT NULL,
    "daysWorked" DECIMAL(6,2) NOT NULL,
    "lateCount" INTEGER NOT NULL DEFAULT 0,
    "lateDeductionDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "otWorkingMinutes" INTEGER NOT NULL DEFAULT 0,
    "otOffDayMinutes" INTEGER NOT NULL DEFAULT 0,
    "compOffDays" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "openMissedPunch" INTEGER NOT NULL DEFAULT 0,
    "countsByCode" JSONB NOT NULL,
    "netPayableDays" DECIMAL(6,2) NOT NULL,
    "netLopDays" DECIMAL(6,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendancePayrollSummary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "mockLocationAction" "AttendanceMockLocationAction" NOT NULL DEFAULT 'REFUSE_AND_ALERT',
    "regularisationWindowDays" INTEGER NOT NULL DEFAULT 7,
    "regularisationMonthlyLimit" INTEGER NOT NULL DEFAULT 3,
    "lateEveryN" INTEGER NOT NULL DEFAULT 3,
    "hoursMode" TEXT NOT NULL DEFAULT 'GROSS',
    "otEnabled" BOOLEAN NOT NULL DEFAULT true,
    "otRoundingMin" INTEGER NOT NULL DEFAULT 15,
    "offDayWorkEarns" TEXT NOT NULL DEFAULT 'COMP_OFF',
    "unresolvedMpAtLock" TEXT NOT NULL DEFAULT 'A',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "AttendanceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceAlert" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "AttendanceAlertKind" NOT NULL,
    "employeeId" TEXT,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "details" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolution" TEXT,

    CONSTRAINT "AttendanceAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRelay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "relayId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "secretEnc" TEXT NOT NULL,
    "previousSecretEnc" TEXT,
    "previousSecretExpiresAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "lastHeartbeat" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "AttendanceRelay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRelayAck" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "relayId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "bodyHash" TEXT NOT NULL,
    "ack" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceRelayAck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceException" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "attendanceDate" DATE,
    "rawPunchId" TEXT,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "AttendanceException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveSetting" (
    "tenantId" TEXT NOT NULL,
    "backdateDaysDefault" INTEGER NOT NULL DEFAULT 3,
    "coverageMinPercent" INTEGER NOT NULL DEFAULT 75,
    "autoAdjustAbsence" BOOLEAN NOT NULL DEFAULT false,
    "cancelApprovedNeedsApproval" BOOLEAN NOT NULL DEFAULT false,
    "optionalHolidayNeedsApproval" BOOLEAN NOT NULL DEFAULT false,
    "holidayOnWeekOffRule" "HolidaySubstituteRule" NOT NULL DEFAULT 'NONE',
    "adjustmentMdApprovalAbove" DECIMAL(6,2),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveSetting_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "LeaveType" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "LeaveCategory" NOT NULL,
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "colour" TEXT NOT NULL DEFAULT '#3B5CCC',
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "status" "LeavePolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicyItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "accrualMethod" "LeaveAccrualMethod" NOT NULL DEFAULT 'YEARLY_UPFRONT',
    "accrualDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "perDaysWorked" INTEGER,
    "minDaysWorkedBeforeAccrual" INTEGER,
    "maxBalance" DECIMAL(6,2),
    "carryForwardMax" DECIMAL(6,2),
    "lapseAtYearEnd" BOOLEAN NOT NULL DEFAULT true,
    "encashOnExit" BOOLEAN NOT NULL DEFAULT false,
    "encashOnExitMax" DECIMAL(6,2),
    "encashYearly" BOOLEAN NOT NULL DEFAULT false,
    "encashAboveDays" DECIMAL(6,2),
    "encashMaxPerYear" DECIMAL(6,2),
    "halfDayAllowed" BOOLEAN NOT NULL DEFAULT true,
    "minPerRequest" DECIMAL(5,2),
    "maxPerRequest" DECIMAL(5,2),
    "maxRequestsPerMonth" INTEGER,
    "noticeDays" INTEGER NOT NULL DEFAULT 0,
    "noticeAppliesAboveDays" DECIMAL(5,2),
    "backdateDays" INTEGER NOT NULL DEFAULT 3,
    "postFactoDays" INTEGER,
    "docRequiredAboveDays" DECIMAL(5,2),
    "docRequiredAlways" BOOLEAN NOT NULL DEFAULT false,
    "docGraceDays" INTEGER NOT NULL DEFAULT 3,
    "reasonRequired" BOOLEAN NOT NULL DEFAULT true,
    "genders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employmentTypeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allowedInProbation" BOOLEAN NOT NULL DEFAULT true,
    "branchIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "minServiceDays" INTEGER NOT NULL DEFAULT 0,
    "sandwichRule" BOOLEAN NOT NULL DEFAULT false,
    "cannotClubWith" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "advanceAllowedDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "useUpcomingAccrual" BOOLEAN NOT NULL DEFAULT false,
    "proRataJoiners" BOOLEAN NOT NULL DEFAULT true,
    "recoverOnExit" BOOLEAN NOT NULL DEFAULT false,
    "longLeaveThresholdDays" DECIMAL(5,2),
    "expiryDays" INTEGER,
    "optionalQuota" INTEGER,
    "perEventDays" DECIMAL(6,2),
    "oncePerEmployment" BOOLEAN NOT NULL DEFAULT false,
    "countsOffDays" BOOLEAN NOT NULL DEFAULT false,
    "hrApproves" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeavePolicyItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicyAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "label" TEXT,
    "employmentTypeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "branchIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "departmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "designationLevels" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "gradeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "employeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "LeavePolicyAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveBalance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "leaveYear" INTEGER NOT NULL,
    "opening" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrued" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "used" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "pending" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "lapsed" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "encashed" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "carriedOut" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "adjusted" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "available" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "nextAccrualDate" DATE,
    "nextAccrualDays" DECIMAL(6,2),
    "frozen" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveLedgerEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "leaveYear" INTEGER NOT NULL,
    "entryType" "LeaveLedgerType" NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT,
    "reason" TEXT,
    "dedupeKey" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "kind" "LeaveRequestKind" NOT NULL DEFAULT 'APPLY',
    "parentRequestId" TEXT,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "fromPortion" "LeavePortion" NOT NULL DEFAULT 'FULL',
    "toPortion" "LeavePortion" NOT NULL DEFAULT 'FULL',
    "days" DECIMAL(6,2) NOT NULL,
    "status" "LeaveRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "documentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "docDueDate" DATE,
    "appliedByUserId" TEXT NOT NULL,
    "appliedByHr" BOOLEAN NOT NULL DEFAULT false,
    "approvalRequestId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionComment" TEXT,
    "delegateEmployeeId" TEXT,
    "holidayId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequestDay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leaveRequestId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "portion" "LeavePortion" NOT NULL DEFAULT 'FULL',
    "countedDays" DECIMAL(3,1) NOT NULL,
    "isSandwich" BOOLEAN NOT NULL DEFAULT false,
    "isOff" BOOLEAN NOT NULL DEFAULT false,
    "status" "LeaveDayStatus" NOT NULL DEFAULT 'ACTIVE',
    "leaveYear" INTEGER NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "LeaveRequestDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveEncashment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "leaveYear" INTEGER NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "dailyRatePaise" BIGINT,
    "amountPaise" BIGINT,
    "reason" "LeaveEncashReason" NOT NULL,
    "payrollRunId" TEXT,
    "fnfSettlementId" TEXT,
    "yearEndRunId" TEXT,
    "status" "LeaveEncashStatus" NOT NULL DEFAULT 'PROPOSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "LeaveEncashment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveYearEndRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leaveYear" INTEGER NOT NULL,
    "status" "LeaveYearEndStatus" NOT NULL DEFAULT 'PREVIEW',
    "startedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "summary" JSONB NOT NULL DEFAULT '{}',
    "rows" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveYearEndRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HolidayCalendar" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "stateCode" TEXT NOT NULL,
    "optionalQuota" INTEGER NOT NULL DEFAULT 2,
    "status" "HolidayCalendarStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "copiedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "HolidayCalendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HolidayCalendarBranch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "calendarId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE,

    CONSTRAINT "HolidayCalendarBranch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "calendarId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "type" "HolidayType" NOT NULL,
    "dateToConfirm" BOOLEAN NOT NULL DEFAULT false,
    "substituteRule" "HolidaySubstituteRule" NOT NULL DEFAULT 'NONE',
    "movedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptionalHolidayChoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "holidayId" TEXT NOT NULL,
    "leaveRequestId" TEXT,
    "status" "OptionalHolidayChoiceStatus" NOT NULL DEFAULT 'PICKED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OptionalHolidayChoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompOffCredit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workedDate" DATE NOT NULL,
    "attendanceDayId" TEXT,
    "workedMinutes" INTEGER,
    "days" DECIMAL(3,1) NOT NULL,
    "usedDays" DECIMAL(3,1) NOT NULL DEFAULT 0,
    "status" "CompOffStatus" NOT NULL DEFAULT 'PENDING',
    "expiresOn" DATE NOT NULL,
    "approvalRequestId" TEXT,
    "note" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "CompOffCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskCategory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "departmentId" TEXT,
    "colour" TEXT NOT NULL DEFAULT '#0B6E73',
    "defaultProofRequired" BOOLEAN NOT NULL DEFAULT false,
    "verificationMode" "TaskVerificationMode",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "origin" "TaskOrigin" NOT NULL DEFAULT 'ASSIGNED',
    "assigneeEmployeeId" TEXT NOT NULL,
    "assignedByEmployeeId" TEXT NOT NULL,
    "verifierEmployeeId" TEXT,
    "teamManagerIdSnapshot" TEXT,
    "departmentIdSnapshot" TEXT,
    "projectId" TEXT,
    "categoryId" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "startDate" DATE,
    "dueAt" TIMESTAMP(3),
    "originalDueAt" TIMESTAMP(3),
    "estimatedMinutes" INTEGER,
    "loggedMinutes" INTEGER NOT NULL DEFAULT 0,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "blockedReason" "TaskBlockedReason",
    "blockedNote" TEXT,
    "blockedAt" TIMESTAMP(3),
    "cancelReason" "TaskCancelReason",
    "cancelNote" TEXT,
    "statusBeforeCancel" "TaskStatus",
    "proofRequired" BOOLEAN NOT NULL DEFAULT false,
    "checklistRequired" BOOLEAN NOT NULL DEFAULT false,
    "verificationRequired" BOOLEAN NOT NULL DEFAULT false,
    "proposalStatus" "TaskProposalStatus",
    "proposalNote" TEXT,
    "approvalRequestId" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "batchId" TEXT,
    "templateId" TEXT,
    "recurrenceRuleId" TEXT,
    "occurrenceDate" DATE,
    "carryForwardCount" INTEGER NOT NULL DEFAULT 0,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "seenAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskChecklistItem" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    "doneAt" TIMESTAMP(3),
    "doneById" TEXT,

    CONSTRAINT "TaskChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskComment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorEmployeeId" TEXT NOT NULL,
    "kind" "TaskCommentKind" NOT NULL DEFAULT 'COMMENT',
    "body" TEXT NOT NULL,
    "mentionedEmployeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "editedAt" TIMESTAMP(3),
    "clientAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskAttachment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "commentId" TEXT,
    "documentId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA,
    "purpose" "TaskAttachmentPurpose" NOT NULL DEFAULT 'REFERENCE',
    "capturedAt" TIMESTAMP(3),
    "gpsLat" DECIMAL(9,6),
    "gpsLng" DECIMAL(9,6),
    "fromCamera" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskStatusHistory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "event" "TaskHistoryEvent" NOT NULL,
    "fromStatus" "TaskStatus",
    "toStatus" "TaskStatus",
    "fromAssigneeId" TEXT,
    "toAssigneeId" TEXT,
    "fromDueAt" TIMESTAMP(3),
    "toDueAt" TIMESTAMP(3),
    "reason" TEXT,
    "actorEmployeeId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientAt" TIMESTAMP(3),

    CONSTRAINT "TaskStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "TaskTemplateScope" NOT NULL DEFAULT 'PERSONAL',
    "ownerEmployeeId" TEXT,
    "departmentId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "categoryId" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "dueRule" JSONB NOT NULL DEFAULT '{"dayOffset":0,"time":"18:30"}',
    "estimatedMinutes" INTEGER,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "proofRequired" BOOLEAN NOT NULL DEFAULT false,
    "verificationRequired" BOOLEAN NOT NULL DEFAULT false,
    "defaultProjectId" TEXT,
    "defaultAssigneeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurrenceRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "assigneeEmployeeIds" TEXT[],
    "backupEmployeeId" TEXT,
    "projectId" TEXT,
    "frequency" "RecurrenceFrequency" NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "byWeekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "byMonthDay" INTEGER,
    "dueTime" TEXT NOT NULL DEFAULT '18:30',
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "maxOccurrences" INTEGER,
    "skipNonWorkingDays" BOOLEAN NOT NULL DEFAULT true,
    "onLeave" "RecurrenceOnLeave" NOT NULL DEFAULT 'SKIP_NOTIFY',
    "ifPreviousOpen" "RecurrenceIfPreviousOpen" NOT NULL DEFAULT 'KEEP_OPEN',
    "pausedAt" TIMESTAMP(3),
    "lastGeneratedOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurrenceRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "departmentId" TEXT,
    "verificationMode" "TaskVerificationMode" NOT NULL DEFAULT 'OPTIONAL',
    "countOnlyVerified" BOOLEAN NOT NULL DEFAULT false,
    "peerAssignment" TEXT NOT NULL DEFAULT 'OFF',
    "functionalManagersCanAssign" BOOLEAN NOT NULL DEFAULT false,
    "hrCanAssignCompanyWide" BOOLEAN NOT NULL DEFAULT false,
    "projectRequired" BOOLEAN NOT NULL DEFAULT false,
    "proofCameraOnly" BOOLEAN NOT NULL DEFAULT true,
    "managersSeePersonalTasks" BOOLEAN NOT NULL DEFAULT false,
    "autoCarryForward" BOOLEAN NOT NULL DEFAULT false,
    "excludeLeaveDaysFromOnTime" BOOLEAN NOT NULL DEFAULT true,
    "dueSoonMinutes" INTEGER NOT NULL DEFAULT 120,
    "defaultDueTime" TEXT NOT NULL DEFAULT '18:30',
    "eodSummaryTime" TEXT NOT NULL DEFAULT '19:00',
    "eodEmailCopy" BOOLEAN NOT NULL DEFAULT false,
    "mdDailyDigestTime" TEXT DEFAULT '08:30',
    "mdWeeklyDigestDay" INTEGER DEFAULT 1,
    "quietHoursStart" TEXT NOT NULL DEFAULT '21:00',
    "quietHoursEnd" TEXT NOT NULL DEFAULT '08:00',
    "attachmentRetentionDays" INTEGER NOT NULL DEFAULT 1095,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskSummarySnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "TaskSummaryKind" NOT NULL,
    "recipientEmployeeId" TEXT NOT NULL,
    "scopeManagerId" TEXT,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "headline" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "pendingTaskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "emailedAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "actedAt" TIMESTAMP(3),

    CONSTRAINT "TaskSummarySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkNotification" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recipientEmployeeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "href" TEXT,
    "taskId" TEXT,
    "actorEmployeeId" TEXT,
    "groupKey" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "holdUntil" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityType" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "departmentId" TEXT,
    "billable" BOOLEAN NOT NULL DEFAULT true,
    "unit" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetPolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "departmentId" TEXT,
    "mode" "TimesheetMode" NOT NULL DEFAULT 'TASK',
    "period" "TimesheetPeriod" NOT NULL DEFAULT 'WEEKLY',
    "weekStartDay" INTEGER NOT NULL DEFAULT 1,
    "amberGapMinutes" INTEGER NOT NULL DEFAULT 60,
    "redOverMinutes" INTEGER NOT NULL DEFAULT 15,
    "requireNoteOnRed" BOOLEAN NOT NULL DEFAULT false,
    "maxMinutesPerDay" INTEGER NOT NULL DEFAULT 1440,
    "reminders" JSONB NOT NULL DEFAULT '{"friday":"17:00","monday":"10:00"}',
    "costBasis" TEXT NOT NULL DEFAULT 'CTC',
    "standardHoursPerMonth" DECIMAL(6,2) NOT NULL DEFAULT 208,
    "billableEnabled" BOOLEAN NOT NULL DEFAULT false,
    "teamEntryAutoApprove" BOOLEAN NOT NULL DEFAULT true,
    "otRequiresTimesheet" BOOLEAN NOT NULL DEFAULT false,
    "managersSeeCost" BOOLEAN NOT NULL DEFAULT false,
    "includeOtCost" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimesheetPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Timesheet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "mode" "TimesheetMode" NOT NULL DEFAULT 'TASK',
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'DRAFT',
    "totalMinutes" INTEGER NOT NULL DEFAULT 0,
    "deviceMinutes" INTEGER,
    "flags" JSONB NOT NULL DEFAULT '{}',
    "employeeNote" TEXT,
    "approverComment" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approverEmployeeId" TEXT,
    "approvalRequestId" TEXT,
    "lockedAt" TIMESTAMP(3),
    "unlockedAt" TIMESTAMP(3),
    "unlockReason" TEXT,
    "round" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Timesheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimesheetEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "timesheetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "taskId" TEXT,
    "projectId" TEXT,
    "activityTypeId" TEXT,
    "minutes" INTEGER NOT NULL,
    "note" TEXT,
    "summaryText" TEXT,
    "quantity" DECIMAL(12,2),
    "billable" BOOLEAN,
    "source" "TimesheetEntrySource" NOT NULL DEFAULT 'MANUAL',
    "enteredById" TEXT NOT NULL,
    "approverComment" TEXT,
    "costRatePaisePerHour" BIGINT,
    "costPaise" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimesheetEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceDay_tenantId_attendanceDate_status_idx" ON "AttendanceDay"("tenantId", "attendanceDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceDay_tenantId_employeeId_attendanceDate_key" ON "AttendanceDay"("tenantId", "employeeId", "attendanceDate");

-- CreateIndex
CREATE INDEX "AttendanceRegularisation_tenantId_employeeId_fromDate_idx" ON "AttendanceRegularisation"("tenantId", "employeeId", "fromDate");

-- CreateIndex
CREATE INDEX "AttendanceRegularisation_tenantId_status_idx" ON "AttendanceRegularisation"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePeriodLock_tenantId_periodStart_key" ON "AttendancePeriodLock"("tenantId", "periodStart");

-- CreateIndex
CREATE INDEX "AttendancePayrollSummary_tenantId_lockId_idx" ON "AttendancePayrollSummary"("tenantId", "lockId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePayrollSummary_tenantId_periodStart_employeeId_key" ON "AttendancePayrollSummary"("tenantId", "periodStart", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceSettings_tenantId_key" ON "AttendanceSettings"("tenantId");

-- CreateIndex
CREATE INDEX "AttendanceAlert_tenantId_resolvedAt_occurredAt_idx" ON "AttendanceAlert"("tenantId", "resolvedAt", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRelay_relayId_key" ON "AttendanceRelay"("relayId");

-- CreateIndex
CREATE INDEX "AttendanceRelay_tenantId_integrationId_idx" ON "AttendanceRelay"("tenantId", "integrationId");

-- CreateIndex
CREATE INDEX "AttendanceRelayAck_tenantId_createdAt_idx" ON "AttendanceRelayAck"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRelayAck_relayId_seq_key" ON "AttendanceRelayAck"("relayId", "seq");

-- CreateIndex
CREATE INDEX "AttendanceException_tenantId_resolvedAt_idx" ON "AttendanceException"("tenantId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceException_tenantId_employeeId_type_attendanceDate_key" ON "AttendanceException"("tenantId", "employeeId", "type", "attendanceDate");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveType_tenantId_code_key" ON "LeaveType"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "LeavePolicy_tenantId_name_key" ON "LeavePolicy"("tenantId", "name");

-- CreateIndex
CREATE INDEX "LeavePolicyItem_tenantId_idx" ON "LeavePolicyItem"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "LeavePolicyItem_policyId_leaveTypeId_key" ON "LeavePolicyItem"("policyId", "leaveTypeId");

-- CreateIndex
CREATE INDEX "LeavePolicyAssignment_tenantId_priority_idx" ON "LeavePolicyAssignment"("tenantId", "priority");

-- CreateIndex
CREATE INDEX "LeaveBalance_tenantId_leaveYear_idx" ON "LeaveBalance"("tenantId", "leaveYear");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveBalance_tenantId_employeeId_leaveTypeId_leaveYear_key" ON "LeaveBalance"("tenantId", "employeeId", "leaveTypeId", "leaveYear");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_tenantId_employeeId_leaveTypeId_leaveYear_idx" ON "LeaveLedgerEntry"("tenantId", "employeeId", "leaveTypeId", "leaveYear");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_tenantId_sourceType_sourceId_idx" ON "LeaveLedgerEntry"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveLedgerEntry_tenantId_dedupeKey_key" ON "LeaveLedgerEntry"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "LeaveRequest_tenantId_employeeId_fromDate_idx" ON "LeaveRequest"("tenantId", "employeeId", "fromDate");

-- CreateIndex
CREATE INDEX "LeaveRequest_tenantId_status_idx" ON "LeaveRequest"("tenantId", "status");

-- CreateIndex
CREATE INDEX "LeaveRequestDay_tenantId_employeeId_date_idx" ON "LeaveRequestDay"("tenantId", "employeeId", "date");

-- CreateIndex
CREATE INDEX "LeaveRequestDay_tenantId_date_idx" ON "LeaveRequestDay"("tenantId", "date");

-- CreateIndex
CREATE INDEX "LeaveEncashment_tenantId_status_idx" ON "LeaveEncashment"("tenantId", "status");

-- CreateIndex
CREATE INDEX "LeaveEncashment_tenantId_employeeId_idx" ON "LeaveEncashment"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "LeaveYearEndRun_tenantId_leaveYear_idx" ON "LeaveYearEndRun"("tenantId", "leaveYear");

-- CreateIndex
CREATE INDEX "HolidayCalendar_tenantId_year_stateCode_idx" ON "HolidayCalendar"("tenantId", "year", "stateCode");

-- CreateIndex
CREATE UNIQUE INDEX "HolidayCalendar_tenantId_name_year_key" ON "HolidayCalendar"("tenantId", "name", "year");

-- CreateIndex
CREATE INDEX "HolidayCalendarBranch_tenantId_branchId_idx" ON "HolidayCalendarBranch"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "Holiday_tenantId_date_idx" ON "Holiday"("tenantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Holiday_calendarId_date_name_key" ON "Holiday"("calendarId", "date", "name");

-- CreateIndex
CREATE INDEX "OptionalHolidayChoice_tenantId_employeeId_idx" ON "OptionalHolidayChoice"("tenantId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "OptionalHolidayChoice_employeeId_holidayId_key" ON "OptionalHolidayChoice"("employeeId", "holidayId");

-- CreateIndex
CREATE INDEX "CompOffCredit_tenantId_employeeId_status_idx" ON "CompOffCredit"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE INDEX "CompOffCredit_tenantId_expiresOn_idx" ON "CompOffCredit"("tenantId", "expiresOn");

-- CreateIndex
CREATE UNIQUE INDEX "TaskCategory_tenantId_name_key" ON "TaskCategory"("tenantId", "name");

-- CreateIndex
CREATE INDEX "Task_tenantId_assigneeEmployeeId_status_dueAt_idx" ON "Task"("tenantId", "assigneeEmployeeId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "Task_tenantId_teamManagerIdSnapshot_originalDueAt_idx" ON "Task"("tenantId", "teamManagerIdSnapshot", "originalDueAt");

-- CreateIndex
CREATE INDEX "Task_tenantId_projectId_originalDueAt_idx" ON "Task"("tenantId", "projectId", "originalDueAt");

-- CreateIndex
CREATE INDEX "Task_tenantId_assignedByEmployeeId_originalDueAt_idx" ON "Task"("tenantId", "assignedByEmployeeId", "originalDueAt");

-- CreateIndex
CREATE INDEX "Task_tenantId_batchId_idx" ON "Task"("tenantId", "batchId");

-- CreateIndex
CREATE INDEX "Task_tenantId_status_dueAt_idx" ON "Task"("tenantId", "status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "Task_recurrenceRuleId_assigneeEmployeeId_occurrenceDate_key" ON "Task"("recurrenceRuleId", "assigneeEmployeeId", "occurrenceDate");

-- CreateIndex
CREATE INDEX "TaskChecklistItem_taskId_position_idx" ON "TaskChecklistItem"("taskId", "position");

-- CreateIndex
CREATE INDEX "TaskComment_taskId_createdAt_idx" ON "TaskComment"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "TaskAttachment_taskId_idx" ON "TaskAttachment"("taskId");

-- CreateIndex
CREATE INDEX "TaskStatusHistory_taskId_at_idx" ON "TaskStatusHistory"("taskId", "at");

-- CreateIndex
CREATE INDEX "TaskStatusHistory_tenantId_event_at_idx" ON "TaskStatusHistory"("tenantId", "event", "at");

-- CreateIndex
CREATE INDEX "TaskTemplate_tenantId_scope_isActive_idx" ON "TaskTemplate"("tenantId", "scope", "isActive");

-- CreateIndex
CREATE INDEX "RecurrenceRule_tenantId_pausedAt_idx" ON "RecurrenceRule"("tenantId", "pausedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TaskSettings_tenantId_departmentId_key" ON "TaskSettings"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "TaskSummarySnapshot_tenantId_recipientEmployeeId_generatedA_idx" ON "TaskSummarySnapshot"("tenantId", "recipientEmployeeId", "generatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TaskSummarySnapshot_tenantId_kind_recipientEmployeeId_perio_key" ON "TaskSummarySnapshot"("tenantId", "kind", "recipientEmployeeId", "periodStart");

-- CreateIndex
CREATE INDEX "WorkNotification_tenantId_recipientEmployeeId_readAt_create_idx" ON "WorkNotification"("tenantId", "recipientEmployeeId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "WorkNotification_tenantId_groupKey_idx" ON "WorkNotification"("tenantId", "groupKey");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityType_tenantId_code_key" ON "ActivityType"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "TimesheetPolicy_tenantId_departmentId_key" ON "TimesheetPolicy"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "Timesheet_tenantId_status_periodStart_idx" ON "Timesheet"("tenantId", "status", "periodStart");

-- CreateIndex
CREATE INDEX "Timesheet_tenantId_approverEmployeeId_status_idx" ON "Timesheet"("tenantId", "approverEmployeeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Timesheet_tenantId_employeeId_periodStart_key" ON "Timesheet"("tenantId", "employeeId", "periodStart");

-- CreateIndex
CREATE INDEX "TimesheetEntry_tenantId_projectId_workDate_idx" ON "TimesheetEntry"("tenantId", "projectId", "workDate");

-- CreateIndex
CREATE INDEX "TimesheetEntry_tenantId_employeeId_workDate_idx" ON "TimesheetEntry"("tenantId", "employeeId", "workDate");

-- CreateIndex
CREATE INDEX "TimesheetEntry_timesheetId_idx" ON "TimesheetEntry"("timesheetId");

-- CreateIndex
CREATE INDEX "TimesheetEntry_taskId_idx" ON "TimesheetEntry"("taskId");

-- AddForeignKey
ALTER TABLE "AttendancePayrollSummary" ADD CONSTRAINT "AttendancePayrollSummary_lockId_fkey" FOREIGN KEY ("lockId") REFERENCES "AttendancePeriodLock"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeavePolicyItem" ADD CONSTRAINT "LeavePolicyItem_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeavePolicyItem" ADD CONSTRAINT "LeavePolicyItem_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeavePolicyAssignment" ADD CONSTRAINT "LeavePolicyAssignment_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveBalance" ADD CONSTRAINT "LeaveBalance_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_parentRequestId_fkey" FOREIGN KEY ("parentRequestId") REFERENCES "LeaveRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequestDay" ADD CONSTRAINT "LeaveRequestDay_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HolidayCalendarBranch" ADD CONSTRAINT "HolidayCalendarBranch_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "HolidayCalendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "HolidayCalendar"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptionalHolidayChoice" ADD CONSTRAINT "OptionalHolidayChoice_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "Holiday"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "TaskCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "TaskTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_recurrenceRuleId_fkey" FOREIGN KEY ("recurrenceRuleId") REFERENCES "RecurrenceRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskChecklistItem" ADD CONSTRAINT "TaskChecklistItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskAttachment" ADD CONSTRAINT "TaskAttachment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskAttachment" ADD CONSTRAINT "TaskAttachment_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "TaskComment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskStatusHistory" ADD CONSTRAINT "TaskStatusHistory_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurrenceRule" ADD CONSTRAINT "RecurrenceRule_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "TaskTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_timesheetId_fkey" FOREIGN KEY ("timesheetId") REFERENCES "Timesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimesheetEntry" ADD CONSTRAINT "TimesheetEntry_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "ActivityType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

