// HRMS API v1: attendance (phone punch) contract, shared with the mobile app.
// zod only, like the rest of this folder.
import { z } from "zod";

export const ATTENDANCE_SOURCES = ["BIOMETRIC", "MOBILE", "BOTH"] as const;
export const PUNCH_DIRECTIONS = ["IN", "OUT"] as const;

/**
 * Error codes these endpoints add to the common ones (forbidden, validation_failed, ...):
 * - outside_geofence: refused, the person is outside every allowed location (nothing stored)
 * - selfie_required: the branch needs a selfie with each phone punch
 * - invalid_punch_time: phone time is in the future or older than the 7-day offline limit
 * - mock_location: refused, the phone reported a faked location and the company refuses those (nothing stored, HR alerted)
 * - ENGINE_NOT_CONNECTED: the attendance engine isn't installed on this server yet (503)
 */
export const ATTENDANCE_ERROR_CODES = ["outside_geofence", "selfie_required", "invalid_punch_time", "mock_location", "ENGINE_NOT_CONNECTED"] as const;
export type AttendanceErrorCode = (typeof ATTENDANCE_ERROR_CODES)[number];

/** POST /api/v1/attendance/mobile-punch */
export const MobilePunchRequestSchema = z
  .object({
    /** The app's outbox id; sending the same id again never creates a second punch. */
    clientMutationId: z.uuid(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    /** Reported GPS accuracy in metres. */
    accuracyM: z.number().min(0).max(10_000),
    /** Phone time when the button was pressed, ISO 8601 with offset. */
    clientAt: z.iso.datetime({ offset: true }),
    direction: z.enum(PUNCH_DIRECTIONS).optional(),
    /** Id from POST /api/v1/attendance/selfies (upload the photo first). Must be yours, unused and under 15 minutes old. */
    selfieDocumentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "Invalid selfie reference").optional(),
    isMockLocation: z.boolean().optional(),
    /** True when the punch was saved on the phone without network and is being sent later. */
    savedOffline: z.boolean().optional(),
    /** Phone time since boot (Android elapsedRealtime, iOS systemUptime) when the button was pressed, in ms. Send with elapsedAtSendMs. */
    elapsedAtTapMs: z.number().int().min(0).max(1e13).optional(),
    /** Phone time since boot when this request is sent, in ms. Lets the server check the phone clock wasn't changed. */
    elapsedAtSendMs: z.number().int().min(0).max(1e13).optional(),
    /** Optional reason, shown to the approvers when the punch is outside the allowed locations. */
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type MobilePunchRequest = z.infer<typeof MobilePunchRequestSchema>;

export const PunchStatusSchema = z.enum(["AUTO_APPROVED", "PENDING_APPROVAL", "APPROVED", "REJECTED", "NOT_NEEDED"]);
export type PunchStatus = z.infer<typeof PunchStatusSchema>;

export const MobilePunchResultSchema = z.object({
  /** APPLIED = stored now; DUPLICATE = this clientMutationId was stored earlier (same result returned). */
  result: z.enum(["APPLIED", "DUPLICATE"]),
  rawPunchId: z.string(),
  /** IST wall-clock time of the punch, "2026-12-10T09:42:00". */
  punchLocal: z.string(),
  direction: z.enum(PUNCH_DIRECTIONS).nullable(),
  insideGeofence: z.boolean(),
  geofence: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** Metres outside the nearest allowed location (0 inside, null when no location is set up). */
  outsideByM: z.number().nullable(),
  status: PunchStatusSchema,
  approvalRequestId: z.string().nullable(),
  flags: z.array(z.string()),
  /** Plain message for the person. */
  message: z.string(),
});
export type MobilePunchResult = z.infer<typeof MobilePunchResultSchema>;

export const PunchGeofenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number(),
  lng: z.number(),
  radiusM: z.number().int(),
  /** Where it comes from: the person's own assigned list, or their branch. */
  origin: z.enum(["ASSIGNED", "BRANCH"]),
});
export type PunchGeofence = z.infer<typeof PunchGeofenceSchema>;

export const TodayPunchSchema = z.object({
  id: z.string(),
  /** ISO instant. */
  at: z.string(),
  /** IST wall clock, "2026-12-10T09:42:00". */
  punchLocal: z.string(),
  direction: z.string().nullable(),
  source: z.enum(["MACHINE", "PHONE"]),
  insideGeofence: z.boolean().nullable(),
  status: PunchStatusSchema,
});
export type TodayPunch = z.infer<typeof TodayPunchSchema>;

/** GET /api/v1/attendance/punch-settings */
export const PunchSettingsSchema = z.object({
  /** Today's IST date. */
  date: z.string(),
  effectiveSource: z.enum(ATTENDANCE_SOURCES),
  /** Where the effective source comes from. */
  sourceFrom: z.enum(["EMPLOYEE", "BRANCH", "DEFAULT"]),
  phonePunchAllowed: z.boolean(),
  selfieRequired: z.boolean(),
  /** What happens outside every location: REFUSE, or APPROVAL (sent to the manager and HR). */
  outsidePolicy: z.enum(["REFUSE", "APPROVAL"]),
  /** ANY_ONE of the manager and HR decides, or BOTH must approve. */
  approvalMode: z.enum(["ANY_ONE", "BOTH"]),
  hasAssignedLocations: z.boolean(),
  geofences: z.array(PunchGeofenceSchema),
  todayPunches: z.array(TodayPunchSchema),
  /** How many days a punch saved on the phone without network may wait before it's sent. */
  offlineMaxDays: z.number().int(),
  /** One line for the punch screen. */
  message: z.string(),
});
export type PunchSettings = z.infer<typeof PunchSettingsSchema>;

// ─── My month, one day, regularisations, team today ─────────────────────────
// Dates "YYYY-MM-DD"; months "YYYY-MM"; times are IST wall clock "2026-12-10T09:42:00" (no offset).

const ymdRe = /^\d{4}-\d{2}-\d{2}$/;
const ymRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const hhmmRe = /^([01]\d|2[0-3]):[0-5]\d$/;

export const ATTENDANCE_DAY_STATUSES = [
  "PRESENT", "HALF_DAY", "ABSENT", "MISSED_PUNCH", "WEEKLY_OFF", "HOLIDAY", "WEEKLY_OFF_WORKED", "HOLIDAY_WORKED",
  "ON_LEAVE", "ON_DUTY", "WORK_FROM_HOME", "NOT_JOINED", "SEPARATED",
] as const;
export type AttendanceDayStatus = (typeof ATTENDANCE_DAY_STATUSES)[number];

/** Letter and label for each status, the same ones the web screens show (leave shows its type code instead). */
export const ATTENDANCE_STATUS_META: Record<AttendanceDayStatus, { letter: string; label: string }> = {
  PRESENT: { letter: "P", label: "Present" },
  HALF_DAY: { letter: "HD", label: "Half day" },
  ABSENT: { letter: "A", label: "Absent" },
  MISSED_PUNCH: { letter: "MP", label: "Missed punch" },
  WEEKLY_OFF: { letter: "WO", label: "Week off" },
  HOLIDAY: { letter: "H", label: "Holiday" },
  WEEKLY_OFF_WORKED: { letter: "WOP", label: "Worked on week off" },
  HOLIDAY_WORKED: { letter: "HP", label: "Worked on holiday" },
  ON_LEAVE: { letter: "LV", label: "On leave" },
  ON_DUTY: { letter: "OD", label: "On duty" },
  WORK_FROM_HOME: { letter: "WFH", label: "Work from home" },
  NOT_JOINED: { letter: "–", label: "Before joining" },
  SEPARATED: { letter: "–", label: "After leaving" },
};

/** Flags on a day: LATE, EARLY_OUT, MISSED_PUNCH, IN_PROGRESS (shift still running), REGULARISED, LOCKED (payroll),
 *  PENDING_FIX (a regularisation waits), PENDING_PUNCH (a phone punch waits for approval). */
export const ATTENDANCE_DAY_FLAGS = ["LATE", "EARLY_OUT", "MISSED_PUNCH", "IN_PROGRESS", "REGULARISED", "LOCKED", "PENDING_FIX", "PENDING_PUNCH"] as const;

export const AttendanceShiftRefSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  /** "HH:mm" */
  start: z.string(),
  end: z.string(),
  colour: z.string().nullable(),
});

export const AttendanceDaySchema = z.object({
  date: z.string(),
  /** Null when the day isn't worked out yet (future days, or before attendance started). */
  status: z.enum(ATTENDANCE_DAY_STATUSES).nullable(),
  /** "P", "A", "MP", "CL" (leave type code) ...; "" when status is null. */
  letter: z.string(),
  label: z.string().nullable(),
  /** Payroll code from the engine ("P", "HD", "CL", ...). */
  code: z.string().nullable(),
  firstHalf: z.enum(ATTENDANCE_DAY_STATUSES).nullable(),
  secondHalf: z.enum(ATTENDANCE_DAY_STATUSES).nullable(),
  firstIn: z.string().nullable(),
  lastOut: z.string().nullable(),
  workedMinutes: z.number().int(),
  lateMinutes: z.number().int(),
  earlyOutMinutes: z.number().int(),
  otMinutes: z.number().int(),
  /** 1, 0.5 or 0. */
  payable: z.number(),
  flags: z.array(z.enum(ATTENDANCE_DAY_FLAGS)),
  shift: AttendanceShiftRefSchema.nullable(),
  holidayName: z.string().nullable(),
  leaveCode: z.string().nullable(),
  /** The pending regularisation that covers this day, if any. */
  pendingRegularisationId: z.string().nullable(),
  remarks: z.array(z.string()),
});
export type AttendanceDay = z.infer<typeof AttendanceDaySchema>;

export const AttendanceEmployeeRefSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  code: z.string(),
  photoUrl: z.string().nullable(),
  designation: z.string().nullable(),
  branch: z.string().nullable(),
});
export type AttendanceEmployeeRef = z.infer<typeof AttendanceEmployeeRefSchema>;

export const AttendanceMonthSummarySchema = z.object({
  present: z.number(),
  absent: z.number(),
  halfDay: z.number(),
  missedPunch: z.number(),
  leave: z.number(),
  weeklyOff: z.number(),
  holiday: z.number(),
  onDuty: z.number(),
  late: z.number(),
  earlyOut: z.number(),
  otMinutes: z.number(),
  payableDays: z.number(),
  lopDays: z.number(),
  workingDays: z.number(),
  avgWorkedMinutes: z.number(),
});
export type AttendanceMonthSummary = z.infer<typeof AttendanceMonthSummarySchema>;

/** GET /api/v1/attendance/month?month=YYYY-MM[&employeeId=] */
export const AttendanceMonthQuerySchema = z.object({
  month: z.string().regex(ymRe, "Use YYYY-MM").optional(),
  /** Someone in my team (managers) or anyone (HR). Default: me. */
  employeeId: z.string().min(1).max(40).optional(),
});
export const AttendanceMonthResponseSchema = z.object({
  employee: AttendanceEmployeeRefSchema,
  month: z.string(),
  /** Today's IST date; days after it have no status. */
  today: z.string(),
  /** The month is locked for payroll: no new fixes. */
  locked: z.boolean(),
  days: z.array(AttendanceDaySchema),
  summary: AttendanceMonthSummarySchema,
});
export type AttendanceMonthResponse = z.infer<typeof AttendanceMonthResponseSchema>;

export const AttendancePunchSchema = z.object({
  id: z.string(),
  /** IST wall clock. */
  at: z.string(),
  direction: z.string().nullable(),
  /** DEVICE (biometric machine), MOBILE (phone), MANUAL (added by an approved fix). */
  source: z.enum(["DEVICE", "MOBILE", "MANUAL"]),
  /** Machine name, location name ("Outside Pune HO") or "Phone". */
  where: z.string().nullable(),
  /** False when the punch doesn't count: door machine, phone punch waiting or not approved, ignored by a fix. */
  counted: z.boolean(),
  note: z.string().nullable(),
  flags: z.array(z.string()),
  /** Phone punch selfie id, when one was taken. Fetch it with GET /api/v1/attendance/selfies/{selfieId}. */
  selfieId: z.string().nullable(),
});
export type AttendancePunch = z.infer<typeof AttendancePunchSchema>;

export const REGULARISATION_KINDS = ["FIX_PUNCH", "ON_DUTY", "WFH", "EXEMPT", "MARK_STATUS"] as const;
export const REGULARISATION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "WITHDRAWN"] as const;

export const DayRequestSchema = z.object({
  id: z.string(),
  kind: z.enum(REGULARISATION_KINDS),
  status: z.enum(REGULARISATION_STATUSES),
  reason: z.string(),
  createdAt: z.string(),
  inTime: z.string().nullable(),
  outTime: z.string().nullable(),
  decisionComment: z.string().nullable(),
});

/** GET /api/v1/attendance/day?date=YYYY-MM-DD[&employeeId=] */
export const AttendanceDayQuerySchema = z.object({
  date: z.string().regex(ymdRe, "Use YYYY-MM-DD"),
  employeeId: z.string().min(1).max(40).optional(),
});
export const AttendanceDayResponseSchema = z.object({
  employee: AttendanceEmployeeRefSchema,
  day: AttendanceDaySchema,
  punches: z.array(AttendancePunchSchema),
  requests: z.array(DayRequestSchema),
  /** Show "Regularise": my own day, not locked, not in the future. */
  canRegularise: z.boolean(),
});
export type AttendanceDayResponse = z.infer<typeof AttendanceDayResponseSchema>;

/** POST /api/v1/attendance/regularisations. FIX_PUNCH needs inTime and/or outTime; MARK_STATUS (managers, HR) needs requestedStatus. */
export const RegularisationRequestSchema = z
  .object({
    /** Managers and HR only: raise or mark for someone else. Default: me. */
    employeeId: z.string().min(1).max(40).optional(),
    kind: z.enum(REGULARISATION_KINDS),
    fromDate: z.string().regex(ymdRe, "Pick a date"),
    /** ON_DUTY / WFH ranges; defaults to fromDate. */
    toDate: z.string().regex(ymdRe, "Pick a date").optional(),
    halfDay: z.enum(["FULL", "FIRST", "SECOND"]).optional(),
    /** "HH:mm" IST. */
    inTime: z.string().regex(hhmmRe, "Enter a time like 09:30").optional(),
    outTime: z.string().regex(hhmmRe, "Enter a time like 18:30").optional(),
    /** The out time is on the next day (night shift). */
    outNextDay: z.boolean().optional(),
    requestedStatus: z.enum(["PRESENT", "HALF_DAY", "ABSENT", "ON_DUTY"]).optional(),
    /** One of REGULARISATION_REASONS (free text up to 80 characters is accepted). */
    reason: z.string().trim().min(1, "Pick a reason").max(80),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type RegularisationRequest = z.infer<typeof RegularisationRequestSchema>;

export const REGULARISATION_REASONS = [
  "Forgot to punch",
  "Machine not working",
  "Machine didn't read my finger or face",
  "Client or site visit",
  "Travelling for work",
  "Working from home",
  "Training or event",
  "Phone punch failed",
  "Other",
] as const;

export const RegularisationCreatedSchema = z.object({
  id: z.string(),
  /** APPROVED when a manager or HR marked it (applied at once). */
  status: z.enum(["PENDING", "APPROVED"]),
  /** "Sunil Patil", "Sunil Patil, then HR", "HR". */
  goesTo: z.string(),
  warnings: z.array(z.string()),
  message: z.string(),
});
export type RegularisationCreated = z.infer<typeof RegularisationCreatedSchema>;

/** GET /api/v1/attendance/regularisations?month=YYYY-MM&status=PENDING|APPROVED|REJECTED|WITHDRAWN|ALL (my own) */
export const RegularisationListQuerySchema = z.object({
  month: z.string().regex(ymRe, "Use YYYY-MM").optional(),
  status: z.enum([...REGULARISATION_STATUSES, "ALL"]).optional(),
});
export const RegularisationItemSchema = z.object({
  id: z.string(),
  kind: z.enum(REGULARISATION_KINDS),
  kindLabel: z.string(),
  fromDate: z.string(),
  toDate: z.string(),
  halfDay: z.string(),
  inTime: z.string().nullable(),
  outTime: z.string().nullable(),
  requestedStatus: z.string().nullable(),
  reason: z.string(),
  note: z.string().nullable(),
  status: z.enum(REGULARISATION_STATUSES),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decisionComment: z.string().nullable(),
  /** Names of the people it waits on now. */
  waitingOn: z.array(z.string()),
});
export type RegularisationItem = z.infer<typeof RegularisationItemSchema>;
export const RegularisationListResponseSchema = z.object({
  items: z.array(RegularisationItemSchema),
  /** Fixes allowed per month, used so far this month, and how many days back a fix may go. */
  monthlyLimit: z.number().int(),
  usedThisMonth: z.number().int(),
  windowDays: z.number().int(),
  /** Who a new request goes to. */
  goesTo: z.string(),
});
export type RegularisationListResponse = z.infer<typeof RegularisationListResponseSchema>;

export const WithdrawResultSchema = z.object({ id: z.string(), message: z.string() });

/** GET /api/v1/attendance/team/today?date=YYYY-MM-DD */
export const TeamTodayQuerySchema = z.object({ date: z.string().regex(ymdRe, "Use YYYY-MM-DD").optional() });
export const TEAM_GROUPS = ["NOT_PUNCHED", "LATE", "PRESENT", "ON_LEAVE", "OFF"] as const;
export const TeamPersonSchema = AttendanceEmployeeRefSchema.extend({
  status: z.enum(ATTENDANCE_DAY_STATUSES).nullable(),
  letter: z.string(),
  firstIn: z.string().nullable(),
  lastOut: z.string().nullable(),
  lateMinutes: z.number().int(),
  workedMinutes: z.number().int(),
  shift: AttendanceShiftRefSchema.nullable(),
  leaveCode: z.string().nullable(),
  /** A fix or a phone punch waits for approval. */
  pending: z.boolean(),
  inProgress: z.boolean(),
});
export type TeamPerson = z.infer<typeof TeamPersonSchema>;
export const TeamTodayResponseSchema = z.object({
  date: z.string(),
  today: z.string(),
  /** "team" = my reports; "all" = the whole company (HR). */
  scope: z.enum(["team", "all"]),
  total: z.number().int(),
  counts: z.record(z.enum(TEAM_GROUPS), z.number().int()),
  groups: z.object({
    NOT_PUNCHED: z.array(TeamPersonSchema),
    LATE: z.array(TeamPersonSchema),
    PRESENT: z.array(TeamPersonSchema),
    ON_LEAVE: z.array(TeamPersonSchema),
    OFF: z.array(TeamPersonSchema),
  }),
});
export type TeamTodayResponse = z.infer<typeof TeamTodayResponseSchema>;

/** POST /api/v1/attendance/selfies: send the photo as multipart field "file" (or as the raw image body). JPEG, PNG or WebP, at most 1.5 MB. */
export const SelfieUploadResponseSchema = z.object({
  selfieId: z.string(),
  /** Use it in a punch before this time (15 minutes). */
  expiresAt: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
});
export type SelfieUploadResponse = z.infer<typeof SelfieUploadResponseSchema>;
