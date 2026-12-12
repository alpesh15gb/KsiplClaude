// HRMS API v1 contract: leave, holidays and comp-off (zod only, shared with the mobile app).
// Dates are "YYYY-MM-DD" (IST calendar day); instants are ISO strings. Days come in halves (0.5, 1, 1.5 …).
import { z } from "zod";

export const LEAVE_PORTIONS = ["FULL", "FIRST_HALF", "SECOND_HALF"] as const;
export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED", "PARTIALLY_CANCELLED"] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

// ─── Requests ──────────────────────────────────────────────────────────────

/** POST /leave/preview and POST /leave/requests */
export const LeaveApplyRequestSchema = z.object({
  leaveTypeId: z.string().min(1),
  from: isoDate,
  to: isoDate,
  fromPortion: z.enum(LEAVE_PORTIONS).default("FULL"),
  toPortion: z.enum(LEAVE_PORTIONS).default("FULL"),
  reason: z.string().max(500).nullable().optional(),
  documentIds: z.array(z.string()).max(5).optional(),
});
export type LeaveApplyRequest = z.input<typeof LeaveApplyRequestSchema>;

/** POST /leave/requests/:id/cancel — leave dates out to cancel every remaining day. */
export const LeaveCancelRequestSchema = z.object({ dates: z.array(isoDate).optional(), reason: z.string().max(500).optional() });
export type LeaveCancelRequest = z.infer<typeof LeaveCancelRequestSchema>;

/** POST /leave/approvals/:id/decide — reject needs a comment. */
export const LeaveDecideRequestSchema = z.object({ decision: z.enum(["approve", "reject"]), comment: z.string().max(500).optional() });
export type LeaveDecideRequest = z.infer<typeof LeaveDecideRequestSchema>;

/** POST /leave/comp-off */
export const CompOffClaimRequestSchema = z.object({ workedDate: isoDate, portion: z.enum(["FULL", "HALF"]).default("FULL"), note: z.string().max(300).optional() });
export type CompOffClaimRequest = z.input<typeof CompOffClaimRequestSchema>;

// ─── Responses ─────────────────────────────────────────────────────────────

/** GET /leave/balances → { year, policyName, employee, cards: LeaveBalanceCard[] } */
export type LeaveBalanceCard = {
  leaveTypeId: string; code: string; name: string; colour: string; category: string; isPaid: boolean;
  /** balance: counted against a yearly balance; compoff; optional (optional holidays); per-event (maternity, bereavement…); unpaid (LOP). */
  kind: "balance" | "compoff" | "optional" | "per-event" | "unpaid";
  available: number | null; pending: number; used: number; quota: number | null;
  /** Next credit, e.g. { days: 1.25, on: "2027-01-01" }. */
  next: { days: number; on: string } | null;
  nextExpiry: { days: number; on: string } | null;
  perEventDays: number | null;
  eligible: boolean; ineligibleReason: string | null;
};

/** GET /leave/types */
export type LeaveTypeOption = {
  id: string; code: string; name: string; colour: string; category: string; isPaid: boolean; kind: LeaveBalanceCard["kind"];
  available: number | null; eligible: boolean; ineligibleReason: string | null; perEventDays: number | null;
  halfDayAllowed: boolean; reasonRequired: boolean; noticeDays: number; docRequiredAboveDays: number | null;
};

/** POST /leave/preview */
export type LeavePreview = {
  employee: { id: string; name: string };
  type: { id: string; code: string; name: string; colour: string; isPaid: boolean; category: string };
  days: {
    total: number; workingDays: number; offDays: number; sandwichDays: number;
    lines: { date: string; portion: string; countedDays: number; isOff: boolean; offKind?: string; offLabel?: string; isSandwich: boolean }[];
  };
  validation: {
    ok: boolean;
    errors: { code: string; message: string; overridable: boolean }[];
    warnings: { code: string; message: string }[];
    info: string[];
    docRequired: boolean; docDueDate: string | null;
  };
  balance: { before: number | null; after: number | null; tracks: boolean };
  chain: { order: number; employeeId: string; name: string; role: string }[];
  autoApprove: boolean;
  teamOff: { date: string; names: string[] }[];
};

/** GET /leave/requests (list) and GET /leave/requests/:id */
export type LeaveRequestView = {
  id: string; kind: "APPLY" | "CANCEL"; status: (typeof LEAVE_STATUSES)[number];
  employee: { id: string; name: string; code: string; photoUrl: string | null; designation: string | null };
  type: { id: string; code: string; name: string; colour: string; isPaid: boolean; category: string };
  from: string; to: string; fromPortion: string; toPortion: string; days: number; reason: string | null;
  appliedOn: string; appliedByHr: boolean; decidedAt: string | null; decisionComment: string | null; docDueDate: string | null;
  dayLines: { date: string; portion: string; countedDays: number; isOff: boolean; isSandwich: boolean; status: string; approved: boolean }[];
  approval: { id: string; status: string; steps: { order: number; approverId: string; name: string; status: string; decidedAt: string | null; comment: string | null }[] } | null;
  parentId: string | null;
  canWithdraw: boolean; canCancel: boolean; canDecide: boolean; cancellableDates: string[];
};

/** GET /leave/approvals */
export type LeaveInboxItem = {
  kind: "leave" | "compoff"; id: string; approvalId: string | null;
  employee: { id: string; name: string; photoUrl: string | null; designation: string | null };
  type: { code: string; name: string; colour: string };
  from: string; to: string; fromPortion: string; toPortion: string; days: number; reason: string | null; isCancel: boolean; appliedOn: string;
};

/** GET /leave/holidays */
export type MyHolidaysResponse = {
  year: number;
  employee: { id: string; name: string; branchName: string | null; stateCode: string | null };
  calendar: { id: string; name: string; stateCode: string; stateName: string } | null;
  holidays: {
    id: string; date: string; weekday: string; name: string; type: "NATIONAL" | "STATE" | "FESTIVAL" | "COMPANY" | "OPTIONAL";
    isPast: boolean; onWeeklyOff: boolean; optional: boolean; picked: boolean; pickStatus: "PENDING" | "APPROVED" | null; pickOpen: boolean; leaveRequestId: string | null;
  }[];
  optional: { quota: number; picked: number; left: number; leaveTypeId: string | null };
};

/** GET /leave/calendar?month= */
export type LeaveCalendarCell = { kind: "leave" | "holiday" | "off"; label: string; code?: string; colour?: string; portion?: string; pending?: boolean; requestId?: string } | null;
export type LeaveCalendarMonth = {
  month: string; days: string[]; holidays: { date: string; name: string }[]; offCounts: number[];
  rows: { id: string; name: string; designation: string | null; photoUrl: string | null; cells: LeaveCalendarCell[]; leaveDays: number }[];
  total: number; page: number; pageSize: number; scope: "team" | "all"; canAll: boolean;
};

/** GET /leave/comp-off */
export type CompOffCreditView = { id: string; workedDate: string; days: number; usedDays: number; status: string; expiresOn: string; note: string | null };
