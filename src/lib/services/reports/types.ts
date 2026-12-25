// Company-wide reports: the catalogue and the shapes every report returns.
// Client-safe (no server imports), so the hub, the table and the filter bar can use it.

export type ReportKey = "headcount" | "attendance" | "leave" | "payroll" | "sites" | "tasks";

export type ColumnKind = "text" | "int" | "decimal" | "money" | "date" | "percent";

export type ReportColumn = {
  key: string;
  label: string;
  kind?: ColumnKind;
  /** Secondary line under a text cell on screen (e.g. employee code); exported as its own column. */
  sub?: { key: string; label: string };
  /** Hide on narrow screens (still exported). */
  wide?: boolean;
};

/** Dates are ISO "YYYY-MM-DD" strings in rows; numbers stay numbers. */
export type ReportCell = string | number | null;
export type ReportRow = Record<string, ReportCell>;

export type ReportTable = {
  key: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: ReportRow;
  /** Plain-English line when there are no rows. */
  empty: string;
};

export type Tone = "primary" | "success" | "warning" | "danger" | "info" | "neutral";

export type ReportTile = { label: string; value: string; hint?: string; tone?: Tone };

export type ReportData = {
  key: ReportKey;
  title: string;
  /** "1 Dec 2026 to 11 Dec 2026", "December 2026". */
  periodLabel: string;
  /** "Whole company" or "Your team (6 people)". */
  scopeLabel: string;
  tiles: ReportTile[];
  tables: ReportTable[];
  notes: string[];
  /** Filters in words, for the export header and the audit entry. */
  filtersUsed: string[];
};

export type PeriodMode = "range" | "month";

export type ReportDef = {
  key: ReportKey;
  area: "People" | "Attendance" | "Leave" | "Payroll" | "Sites" | "Tasks";
  title: string;
  description: string;
  icon: "users" | "calendar-check" | "plane" | "indian-rupee" | "hard-hat" | "list-checks";
  period: PeriodMode;
  /** Report-specific status filter (shown after the common filters). */
  statuses?: { value: string; label: string }[];
  /** Payroll needs reports.payroll and salary access; the rest reports.all or reports.team. */
  needsPayroll?: boolean;
};

export const REPORTS: ReportDef[] = [
  {
    key: "headcount",
    area: "People",
    title: "Headcount, joiners and exits",
    description: "Headcount by branch, department, designation and state, with joiners, exits, attrition and gender split.",
    icon: "users",
    period: "range",
  },
  {
    key: "attendance",
    area: "Attendance",
    title: "Monthly attendance summary",
    description: "Present, absent, half days, leave, week offs, holidays, late marks and LOP days for each person.",
    icon: "calendar-check",
    period: "month",
  },
  {
    key: "leave",
    area: "Leave",
    title: "Leave balances and usage",
    description: "Balance and leave taken by leave type for each person, and requests waiting for approval.",
    icon: "plane",
    period: "range",
    statuses: [
      { value: "PENDING", label: "Waiting for approval" },
      { value: "APPROVED", label: "Approved" },
      { value: "REJECTED", label: "Rejected" },
      { value: "ALL", label: "Any status" },
    ],
  },
  {
    key: "payroll",
    area: "Payroll",
    title: "Salary register summary",
    description: "Gross, deductions and net pay with PF, ESI, PT and TDS for a payroll month, in total and per person.",
    icon: "indian-rupee",
    period: "month",
    needsPayroll: true,
  },
  {
    key: "sites",
    area: "Sites",
    title: "Site labour cost",
    description: "What each site cost in people for a month: employees split by timesheet hours, contract labour from the muster, and site expenses.",
    icon: "hard-hat",
    period: "month",
    needsPayroll: true,
  },
  {
    key: "tasks",
    area: "Tasks",
    title: "Tasks done and pending",
    description: "Work done, pending and overdue for the period, by supervisor and by person.",
    icon: "list-checks",
    period: "range",
    statuses: [
      { value: "ALL", label: "Everyone" },
      { value: "OVERDUE", label: "People with overdue work" },
      { value: "PENDING", label: "People with pending work" },
    ],
  },
];

export const REPORT_BY_KEY = Object.fromEntries(REPORTS.map((r) => [r.key, r])) as Record<ReportKey, ReportDef>;

export function isReportKey(v: unknown): v is ReportKey {
  return typeof v === "string" && v in REPORT_BY_KEY;
}

export type ReportFilters = {
  /** Range reports: inclusive ISO dates. */
  from: string;
  to: string;
  /** Month reports: "YYYY-MM". */
  month: string;
  /** True when the month came from the URL (payroll otherwise opens on the latest run). */
  monthGiven: boolean;
  legalEntityId?: string;
  branchId?: string;
  departmentId?: string;
  employmentTypeId?: string;
  status?: string;
};

export type FilterOption = { value: string; label: string };
export type FilterOptions = {
  legalEntities: FilterOption[];
  branches: FilterOption[];
  departments: FilterOption[];
  employmentTypes: FilterOption[];
};

/** Query-string keys the filter bar and the export links use. */
export const FILTER_KEYS = ["from", "to", "month", "entity", "branch", "dept", "type", "status"] as const;
