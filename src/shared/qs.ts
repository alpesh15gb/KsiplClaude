// QS (quantity surveying) work types and the stages each one goes through.
// Shared by the server, the screens and the API. Pure: no database.
//
// The lists follow how a QS team in an Indian construction company works:
// running account (RA) bills to the client, checking subcontractor and
// supplier bills, drafting and issuing work orders, taking measurements for
// the measurement book, keeping the construction program up to date, sending
// MIS / cost reports, and client or contractor meetings.

export const QS_KINDS = ["RA_BILL", "SUB_BILL", "SUPPLIER_BILL", "WORK_ORDER", "MEASUREMENT", "PROGRAM", "REPORT", "MEETING", "SITE_VISIT", "OTHER"] as const;
export type QsKind = (typeof QS_KINDS)[number];

export type QsStage = { key: string; label: string; /** Counts as finished (closed) on the board. */ done?: boolean };

export type QsKindDef = {
  key: QsKind;
  label: string;
  /** Short label for chips and chart legends. */
  short: string;
  /** What the "party" field means for this kind. */
  partyLabel: string | null;
  /** Bills and work orders carry an amount. */
  hasAmount: boolean;
  /** Meetings carry a date/time, minutes and action points. */
  meeting: boolean;
  /** Site visits need no register item; a line is enough. */
  itemOptional: boolean;
  /** Chart / chip colour class suffix (c-blue etc. map to CSS tokens). */
  tone: "blue" | "teal" | "amber" | "green" | "purple" | "coral" | "pink" | "gray" | "red";
  stages: QsStage[];
  hint: string;
};

const HOLD: QsStage[] = [
  { key: "ON_HOLD", label: "On hold" },
  { key: "CANCELLED", label: "Cancelled", done: true },
];

export const QS_KIND_DEFS: Record<QsKind, QsKindDef> = {
  RA_BILL: {
    key: "RA_BILL",
    label: "RA bill to client",
    short: "RA bill",
    partyLabel: "Client",
    hasAmount: true,
    meeting: false,
    itemOptional: false,
    tone: "blue",
    hint: "Running account bills you raise on the client.",
    stages: [
      { key: "PREPARING", label: "Preparing" },
      { key: "SUBMITTED", label: "Submitted to client" },
      { key: "UNDER_CHECK", label: "Under client check" },
      { key: "CERTIFIED", label: "Certified" },
      { key: "PAID", label: "Payment received", done: true },
      ...HOLD,
    ],
  },
  SUB_BILL: {
    key: "SUB_BILL",
    label: "Contractor bill",
    short: "Contractor bill",
    partyLabel: "Contractor",
    hasAmount: true,
    meeting: false,
    itemOptional: false,
    tone: "teal",
    hint: "Subcontractor and labour contractor bills you check and certify.",
    stages: [
      { key: "RECEIVED", label: "Received" },
      { key: "CHECKING", label: "Checking measurements" },
      { key: "CERTIFIED", label: "Certified" },
      { key: "SENT_FOR_PAYMENT", label: "Sent to accounts" },
      { key: "PAID", label: "Paid", done: true },
      ...HOLD,
    ],
  },
  SUPPLIER_BILL: {
    key: "SUPPLIER_BILL",
    label: "Supplier bill",
    short: "Supplier bill",
    partyLabel: "Supplier",
    hasAmount: true,
    meeting: false,
    itemOptional: false,
    tone: "green",
    hint: "Material bills checked against the PO and goods received.",
    stages: [
      { key: "RECEIVED", label: "Received" },
      { key: "VERIFIED", label: "Checked against PO and GRN" },
      { key: "SENT_FOR_PAYMENT", label: "Sent to accounts" },
      { key: "PAID", label: "Paid", done: true },
      ...HOLD,
    ],
  },
  WORK_ORDER: {
    key: "WORK_ORDER",
    label: "Work order",
    short: "Work order",
    partyLabel: "Contractor",
    hasAmount: true,
    meeting: false,
    itemOptional: false,
    tone: "purple",
    hint: "Work orders and amendments for contractors, with rate analysis.",
    stages: [
      { key: "DRAFTING", label: "Drafting and rate analysis" },
      { key: "FOR_APPROVAL", label: "Sent for approval" },
      { key: "ISSUED", label: "Issued" },
      { key: "AMENDED", label: "Amended" },
      { key: "CLOSED", label: "Closed", done: true },
      ...HOLD,
    ],
  },
  MEASUREMENT: {
    key: "MEASUREMENT",
    label: "Measurement / BOQ",
    short: "Measurement",
    partyLabel: null,
    hasAmount: false,
    meeting: false,
    itemOptional: false,
    tone: "amber",
    hint: "Quantity take-off, BOQ, measurement book and reconciliation.",
    stages: [
      { key: "IN_PROGRESS", label: "Taking measurements" },
      { key: "CHECKED", label: "Checked" },
      { key: "RECORDED", label: "Recorded in MB", done: true },
      ...HOLD,
    ],
  },
  PROGRAM: {
    key: "PROGRAM",
    label: "Program / schedule",
    short: "Program",
    partyLabel: null,
    hasAmount: false,
    meeting: false,
    itemOptional: false,
    tone: "coral",
    hint: "Construction program, look-ahead and catch-up schedules.",
    stages: [
      { key: "DRAFTING", label: "Drafting" },
      { key: "SUBMITTED", label: "Submitted" },
      { key: "APPROVED", label: "Approved", done: true },
      { key: "REVISED", label: "Being revised" },
      ...HOLD,
    ],
  },
  REPORT: {
    key: "REPORT",
    label: "Report / MIS",
    short: "Report",
    partyLabel: "Sent to",
    hasAmount: false,
    meeting: false,
    itemOptional: false,
    tone: "pink",
    hint: "MIS, cost reports, cash flow, DPR and reconciliation reports.",
    stages: [
      { key: "IN_PROGRESS", label: "Preparing" },
      { key: "SUBMITTED", label: "Sent", done: true },
      ...HOLD,
    ],
  },
  MEETING: {
    key: "MEETING",
    label: "Meeting",
    short: "Meeting",
    partyLabel: "With",
    hasAmount: false,
    meeting: true,
    itemOptional: false,
    tone: "red",
    hint: "Client, contractor and internal meetings, with minutes and action points.",
    stages: [
      { key: "SCHEDULED", label: "Scheduled" },
      { key: "HELD", label: "Held, actions open" },
      { key: "CLOSED", label: "Actions closed", done: true },
      { key: "CANCELLED", label: "Cancelled", done: true },
    ],
  },
  SITE_VISIT: {
    key: "SITE_VISIT",
    label: "Site visit",
    short: "Site visit",
    partyLabel: null,
    hasAmount: false,
    meeting: false,
    itemOptional: true,
    tone: "gray",
    hint: "Joint measurement or inspection on site.",
    stages: [
      { key: "OPEN", label: "Open" },
      { key: "DONE", label: "Done", done: true },
    ],
  },
  OTHER: {
    key: "OTHER",
    label: "Other QS work",
    short: "Other",
    partyLabel: null,
    hasAmount: false,
    meeting: false,
    itemOptional: true,
    tone: "gray",
    hint: "Anything else; say what in the note.",
    stages: [
      { key: "OPEN", label: "Open" },
      { key: "DONE", label: "Done", done: true },
    ],
  },
};

export const isQsKind = (v: unknown): v is QsKind => typeof v === "string" && (QS_KINDS as readonly string[]).includes(v);

export const qsKindLabel = (k: string | null | undefined) => (k && isQsKind(k) ? QS_KIND_DEFS[k].label : "");
export const qsKindShort = (k: string | null | undefined) => (k && isQsKind(k) ? QS_KIND_DEFS[k].short : "");

export function qsStages(kind: QsKind): QsStage[] {
  return QS_KIND_DEFS[kind].stages;
}

export const firstStage = (kind: QsKind) => QS_KIND_DEFS[kind].stages[0].key;

export function isValidStage(kind: QsKind, stage: string | null | undefined): boolean {
  return !!stage && QS_KIND_DEFS[kind].stages.some((s) => s.key === stage);
}

export function stageLabel(kind: string | null | undefined, stage: string | null | undefined): string {
  if (!stage) return "";
  if (!kind || !isQsKind(kind)) return stage;
  return QS_KIND_DEFS[kind].stages.find((s) => s.key === stage)?.label ?? stage;
}

export function isDoneStage(kind: QsKind, stage: string): boolean {
  return !!QS_KIND_DEFS[kind].stages.find((s) => s.key === stage)?.done;
}

/** Position of a stage in its flow, for "moved forward" checks and board order (-1 when unknown). */
export const stageIndex = (kind: QsKind, stage: string) => QS_KIND_DEFS[kind].stages.findIndex((s) => s.key === stage);

/** The kinds that make up the "bills" lane on the board. */
export const QS_BILL_KINDS: QsKind[] = ["RA_BILL", "SUB_BILL", "SUPPLIER_BILL"];

/** Overdue: has a due date before today and isn't finished or on hold. */
export function isOverdue(item: { kind: QsKind; stage: string; dueDate: string | null }, todayKey: string): boolean {
  if (!item.dueDate || item.dueDate >= todayKey) return false;
  if (item.stage === "ON_HOLD") return false;
  return !isDoneStage(item.kind, item.stage);
}

/** "₹12.4 L", "₹3.1 Cr", "₹85,000" from paise. */
export function formatAmountShort(paise: bigint | number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  const rupees = Number(paise) / 100;
  if (Math.abs(rupees) >= 1e7) return `₹${(rupees / 1e7).toFixed(2).replace(/\.?0+$/, "")} Cr`;
  if (Math.abs(rupees) >= 1e5) return `₹${(rupees / 1e5).toFixed(2).replace(/\.?0+$/, "")} L`;
  return `₹${Math.round(rupees).toLocaleString("en-IN")}`;
}

/** Parse "12,50,000", "1250000.50" or "12.5L" / "1.2cr" typed in a form to paise. Null when empty or not a number. */
export function parseAmountToPaise(text: string | null | undefined): bigint | null {
  const t = String(text ?? "").trim().toLowerCase().replace(/[₹,\s]/g, "").replace(/^rs\.?/, "");
  if (!t) return null;
  const m = /^(\d+(?:\.\d+)?)(l|lakh|lakhs|cr|crore|crores|k)?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const mult = m[2]?.startsWith("c") ? 1e7 : m[2]?.startsWith("l") ? 1e5 : m[2] === "k" ? 1e3 : 1;
  const paise = Math.round(n * mult * 100);
  if (!Number.isFinite(paise) || paise > 1e15) return null;
  return BigInt(paise);
}

/** One-line label for a register item: "RA-07 · Block C slab". */
export function qsItemLabel(i: { refNo: string | null; title: string }): string {
  return [i.refNo, i.title].filter(Boolean).join(" · ");
}

/** Days at one stage before an open item counts as stuck (7 for a meeting's open actions). */
export const STUCK_DAYS = 15;
export const stuckLimit = (kind: QsKind) => (kind === "MEETING" ? 7 : STUCK_DAYS);

/** Stages an item rests at by design, so time there isn't "stuck" (a live work order). */
const RESTING: Partial<Record<QsKind, string[]>> = { WORK_ORDER: ["ISSUED", "AMENDED"] };

/** Whole days an open item has been at its stage, if that counts as stuck; else null. */
export function stuckDays(item: { kind: QsKind; stage: string; stageSince: string | null }, todayKey: string): number | null {
  if (!item.stageSince || item.stage === "ON_HOLD" || item.stage === "SCHEDULED" || isDoneStage(item.kind, item.stage)) return null;
  if (RESTING[item.kind]?.includes(item.stage)) return null;
  const since = item.stageSince.slice(0, 10);
  const days = Math.floor((Date.parse(`${todayKey}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86400000);
  return days >= stuckLimit(item.kind) ? days : null;
}

/** Monthly staff cost per minute in paise, from monthly cost and standard hours. */
export const costPerMinutePaise = (monthlyPaise: number, standardHours = 208) => (standardHours > 0 ? monthlyPaise / (standardHours * 60) : 0);
