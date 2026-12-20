// Employee Excel sheet: template download, import (check, then save in
// chunks) and export, all in one column layout (employee-sheet-columns.ts), so
// export → edit → import round-trips.
//
// Import rules:
// - Rows are matched on Employee ID. A known code updates that person; a new
//   code adds a person. Exited people are read-only.
// - A blank cell (or a missing column) keeps what's stored; import never clears.
// - Masked values from an export (XXXXXX234F, XXXX XXXX 1234, XXXXXX1234) keep
//   the stored PAN, Aadhaar or account. PAN and account numbers are encrypted
//   with the same column encryption as the forms; Aadhaar keeps the last 4.
// - Job changes (branch, department, designation, manager...) are recorded as
//   job history effective today, like a job change on the profile.
// - Every row is checked before anything is saved; saving re-checks the whole
//   file against the database each time, so a second run of the same file only
//   changes what's still different.
import "server-only";
import { Prisma, type AttendanceSource, type BankAccountType, type EmployeeStatus, type Gender, type JobChangeType, type MaritalStatus, type PaymentMode, type WorkMode } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, audit, type AppContext } from "@/lib/auth/session";
import { can, fieldAccess } from "@/lib/rbac";
import { decryptField, encryptField, last4 } from "@/lib/crypto";
import { BLOOD_GROUPS, INDIAN_STATES, PATTERNS, STATE_BY_CODE } from "@/lib/constants/india";
import { IdentityConflict, changeMachineId, openFirstIdentity } from "@/lib/attendance/identity";
import { readWorkbook, SheetReadError, type RCell } from "@/lib/excel/read";
import { writeWorkbook, type WCell, type WColumn } from "@/lib/excel/workbook";
import { assignShiftPlan } from "./shifts-plans";
import { directoryOrder, directoryWhere, todayIST } from "./employees";
import { LABELS, maskAadhaar, maskAccount, maskPan, type DirectoryParams } from "./employee-schemas";
import {
  FIXED_LISTS,
  IMPORT_CHUNK,
  MAX_IMPORT_ROWS,
  PROBLEMS_HEADER,
  RESULT_HEADER,
  SHEET_COLUMNS,
  type SheetColumn,
  type SheetKey,
  type SheetListName,
} from "./employee-sheet-columns";
import {
  ACCOUNT_TYPE_NAMES,
  ATTENDANCE_NAMES,
  GENDER_NAMES,
  MARITAL_NAMES,
  PAYMENT_MODE_NAMES,
  STATUS_NAMES,
  WORK_MODE_NAMES,
  cellText,
  dayDate,
  digitsOf,
  findTable,
  isMasked,
  lostDigits,
  managerCodeOf,
  normMobile,
  normName,
  parseDate,
  parseState,
  parseYesNo,
  pick,
  unknownHeaders,
  type SheetTable,
} from "./employee-sheet-parse";

const LIVE: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE", "INVITED"];
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/]{0,19}$/;
const BIO_RE = /^[A-Za-z0-9]{1,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export class SheetError extends Error {}

function need(ctx: AppContext, p: "employee.manage" | "employee.view.all") {
  if (!can(ctx.roles, p)) throw new AuthError(p === "employee.manage" ? "Only HR Admin can import employees." : "You don't have access to export people.", 403);
}

const fmt = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
const dayBefore = (d: Date) => new Date(d.getTime() - 86_400_000);
const COL = Object.fromEntries(SHEET_COLUMNS.map((c) => [c.key, c])) as Record<SheetKey, SheetColumn | undefined>;
const label = (k: SheetKey) => COL[k]?.header ?? k;

// ─── Masters and current data ─────────────────────────────────────────────

type Ref = { id: string; name: string; isActive: boolean };

class NameIndex<T extends Ref> {
  private by = new Map<string, T>();
  private dup = new Set<string>();
  constructor(items: T[], keys: (x: T) => (string | null | undefined)[]) {
    // Active entries win over inactive ones with the same name.
    const sorted = [...items].sort((a, b) => Number(b.isActive) - Number(a.isActive));
    for (const it of sorted) {
      for (const k of new Set(keys(it).filter(Boolean).map((x) => normName(x!)))) {
        const prev = this.by.get(k);
        if (prev && prev.id !== it.id) {
          if (prev.isActive === it.isActive) this.dup.add(k);
          continue;
        }
        this.by.set(k, it);
      }
    }
  }
  find(s: string): { hit?: T; ambiguous?: boolean } {
    const k = normName(s);
    if (this.dup.has(k)) return { hit: this.by.get(k), ambiguous: true };
    return { hit: this.by.get(k) };
  }
}

async function loadEmployees(t: string) {
  return prisma.employee.findMany({
    where: { tenantId: t },
    include: { bankAccounts: { where: { isCurrent: true }, orderBy: { effectiveFrom: "desc" }, take: 1 } },
    orderBy: { code: "asc" },
  });
}
type Emp = Awaited<ReturnType<typeof loadEmployees>>[number];

async function loadContext(ctx: AppContext) {
  const t = ctx.tenant.id;
  const today = todayIST();
  const todayD = dayDate(today);
  const [companies, branches, departments, designations, grades, employmentTypes, costCentres, shifts, weeklyOffs, emps, laterJobs, plans] = await Promise.all([
    prisma.legalEntity.findMany({ where: { tenantId: t }, select: { id: true, name: true, tradeName: true, isActive: true, isDefault: true }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
    prisma.branch.findMany({ where: { tenantId: t }, select: { id: true, name: true, code: true, legalEntityId: true, isActive: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId: t }, select: { id: true, name: true, isActive: true, costCentreId: true }, orderBy: { name: "asc" } }),
    prisma.designation.findMany({ where: { tenantId: t }, select: { id: true, name: true, code: true, isActive: true, defaultGradeId: true }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
    prisma.grade.findMany({ where: { tenantId: t }, select: { id: true, name: true, isActive: true }, orderBy: { rank: "asc" } }),
    prisma.employmentType.findMany({ where: { tenantId: t }, orderBy: { name: "asc" } }),
    prisma.costCentre.findMany({ where: { tenantId: t }, select: { id: true, code: true, name: true, isActive: true }, orderBy: { code: "asc" } }),
    prisma.shift.findMany({ where: { tenantId: t, deletedAt: null }, select: { id: true, code: true, name: true, isActive: true }, orderBy: { code: "asc" } }),
    prisma.weeklyOffPattern.findMany({ where: { tenantId: t }, select: { id: true, name: true, isActive: true, isDefault: true }, orderBy: { name: "asc" } }),
    loadEmployees(t),
    prisma.employeeJob.groupBy({ by: ["employeeId"], where: { tenantId: t, changeType: { not: "JOIN" } }, _count: { _all: true } }),
    prisma.employeeShiftPlan.findMany({
      where: { tenantId: t, validFrom: { lte: todayD }, OR: [{ validTo: null }, { validTo: { gte: todayD } }] },
      select: { employeeId: true, shiftId: true, weeklyOffPatternId: true, rotationId: true, validFrom: true },
      orderBy: { validFrom: "asc" },
    }),
  ]);
  const byCode = new Map(emps.map((e) => [e.code.toLowerCase(), e]));
  const byId = new Map(emps.map((e) => [e.id, e]));
  const owner = (pairs: [string | null | undefined, Emp][]) => {
    const m = new Map<string, Emp>();
    for (const [k, e] of pairs) if (k) m.set(k, e);
    return m;
  };
  const panOwner = new Map<string, Emp>();
  const panOf = new Map<string, string>();
  for (const e of emps) {
    if (!e.panEnc) continue;
    try {
      const p = decryptField(e.panEnc);
      if (p) {
        panOwner.set(p, e);
        panOf.set(e.id, p);
      }
    } catch {
      /* unreadable value: treat as not on file for duplicate checks */
    }
  }
  const planBy = new Map<string, (typeof plans)[number]>();
  for (const p of plans) planBy.set(p.employeeId, p); // latest validFrom wins (ordered asc)
  return {
    t,
    today,
    todayD,
    companies,
    branches,
    departments,
    designations,
    grades,
    employmentTypes,
    costCentres,
    shifts,
    weeklyOffs,
    company: new NameIndex(companies, (x) => [x.name, x.tradeName]),
    branch: new NameIndex(branches, (x) => [x.name, x.code]),
    department: new NameIndex(departments, (x) => [x.name]),
    designation: new NameIndex(designations, (x) => [x.name, x.code]),
    grade: new NameIndex(grades, (x) => [x.name]),
    employmentType: new NameIndex(employmentTypes, (x) => [x.name, x.code]),
    costCentre: new NameIndex(costCentres, (x) => [x.code, x.name, `${x.code} - ${x.name}`]),
    shift: new NameIndex(shifts, (x) => [x.code, x.name, `${x.code} - ${x.name}`]),
    weeklyOff: new NameIndex(weeklyOffs, (x) => [x.name]),
    defaultWeeklyOff: weeklyOffs.find((w) => w.isDefault && w.isActive) ?? null,
    emps,
    byCode,
    byId,
    liveByName: (() => {
      const m = new Map<string, Emp | null>();
      for (const e of emps) {
        if (!LIVE.includes(e.status)) continue;
        const k = normName(e.fullName);
        m.set(k, m.has(k) ? null : e);
      }
      return m;
    })(),
    mobileOwner: owner(emps.map((e) => [e.mobile, e])),
    emailOwner: owner(emps.map((e) => [e.workEmail?.toLowerCase(), e])),
    uanOwner: owner(emps.map((e) => [e.uan, e])),
    bioOwner: owner(emps.map((e) => [e.biometricCode?.toLowerCase(), e])),
    panOwner,
    panOf,
    hasJobChanges: new Set(laterJobs.map((j) => j.employeeId)),
    planBy,
    canBank: fieldAccess(ctx.actor, "", "bank") !== "none",
    canShift: can(ctx.roles, "attendance.manage"),
  };
}
type Ctx = Awaited<ReturnType<typeof loadContext>>;

// ─── Lists for drop-downs ─────────────────────────────────────────────────

function sheetLists(c: Ctx): Record<SheetListName, string[]> {
  const active = <T extends { isActive: boolean }>(xs: T[]) => xs.filter((x) => x.isActive);
  const managers = c.emps
    .filter((e) => LIVE.includes(e.status))
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((e) => `${e.fullName} [${e.code}]`);
  return {
    companies: active(c.companies).map((x) => x.name),
    branches: active(c.branches).map((x) => x.name),
    departments: [...new Set(active(c.departments).map((x) => x.name))],
    designations: active(c.designations).map((x) => x.name),
    grades: active(c.grades).map((x) => x.name),
    employmentTypes: active(c.employmentTypes).map((x) => x.name),
    costCentres: active(c.costCentres).map((x) => x.code),
    managers,
    shifts: active(c.shifts).map((x) => x.code),
    weeklyOffs: active(c.weeklyOffs).map((x) => x.name),
    gender: [...FIXED_LISTS.gender],
    marital: [...FIXED_LISTS.marital],
    bloodGroup: [...BLOOD_GROUPS],
    yesNo: [...FIXED_LISTS.yesNo],
    workMode: [...FIXED_LISTS.workMode],
    paymentMode: [...FIXED_LISTS.paymentMode],
    accountType: [...FIXED_LISTS.accountType],
    attendanceSource: [...FIXED_LISTS.attendanceSource],
    status: [...FIXED_LISTS.status],
    states: INDIAN_STATES.map((s) => s.name),
  };
}

function sheetColumns(c: Ctx): WColumn[] {
  return SHEET_COLUMNS.map((col) => ({
    header: col.header,
    width: col.width,
    kind: col.kind,
    required: col.required === "always" || col.required === "new",
    group: col.group,
    list: col.list,
    listAllowOther: col.list === "managers" || col.list === "branches" || col.list === "costCentres" || col.list === "shifts" || (col.list === "status" && c.emps.length > 0),
  }));
}

function instructionsSheet(c: Ctx, mode: "template" | "export") {
  const rows: WCell[][] = [
    [{ v: "PeopleNexa employee sheet", style: "title" }],
    [{ v: mode === "export" ? `Exported on ${c.today}. Edit the Employees sheet and import it back from People > Import.` : "Fill in the Employees sheet, one person per row, then import it from People > Import.", style: "muted" }],
    [],
    [{ v: "How it works", style: "bold" }],
    [{ v: "1. Employee ID matches people. A code already in the app updates that person; a new code adds a new person.", style: "wrap" }],
    [{ v: "2. Columns marked * are needed for new people. For people already in the app, fill only what you want to change.", style: "wrap" }],
    [{ v: "3. A blank cell keeps what's stored. Import never clears a value; clear it on the person's profile.", style: "wrap" }],
    [{ v: "4. Pick departments, designations, branches, managers and other values from the drop-downs. They come from Master data, so add new ones there first.", style: "wrap" }],
    [{ v: "5. PAN and bank account numbers are stored encrypted. Exported sheets show them masked (XXXXXX234F); leave masked values as they are to keep what's stored. Only the last 4 digits of Aadhaar are kept.", style: "wrap" }],
    [{ v: "6. Branch, department, designation, grade, manager or type changes are recorded as job history from today. Shift and weekly off apply from today (or the joining date, if later).", style: "wrap" }],
    [{ v: "7. Before anything is saved you see every row's problems. Download the problem report, fix the rows and import again. Running the same file twice is safe.", style: "wrap" }],
    [{ v: "8. Status, exits and notice: new people can be Active or Draft. Draft people can be made Active here; exits and notice are done on the profile.", style: "wrap" }],
    [],
    [{ v: "Column", style: "bold" }, { v: "Needed", style: "bold" }, { v: "What to enter", style: "bold" }, { v: "Example", style: "bold" }],
    ...SHEET_COLUMNS.map((col) => [
      col.header,
      col.required === "always" ? "Always" : col.required === "new" ? "New people" : "",
      { v: col.help, style: "wrap" as const },
      { v: col.example, style: "muted" as const },
    ]),
    ["FirstName, MiddleName, LastName", "", { v: "Also read in place of Full name (from the old Employee Master). They are joined with spaces.", style: "wrap" }, { v: "A Lingeswar Rao", style: "muted" }],
  ];
  return { name: "Instructions", rows, plainWidths: [30, 12, 95, 26] };
}

// ─── Template ─────────────────────────────────────────────────────────────

export async function buildTemplate(ctx: AppContext): Promise<Buffer> {
  need(ctx, "employee.manage");
  const c = await loadContext(ctx);
  return writeWorkbook({
    title: "Employee import template",
    sheets: [{ name: "Employees", columns: sheetColumns(c), rows: [], blankRows: MAX_IMPORT_ROWS, freezeColumns: 2 }, instructionsSheet(c, "template")],
    lists: sheetLists(c),
  });
}

// ─── Export ───────────────────────────────────────────────────────────────

const joinAddr = (a: unknown) => {
  const o = (a ?? {}) as Record<string, string | undefined>;
  return [o.line1, o.line2].filter((x) => x && x.trim()).join(", ");
};
const addrPart = (a: unknown, k: string) => ((a ?? {}) as Record<string, string | undefined>)[k] ?? "";

export async function exportEmployeesXlsx(ctx: AppContext, params: DirectoryParams): Promise<{ file: Buffer; count: number }> {
  need(ctx, "employee.view.all");
  const c = await loadContext(ctx);
  const ids = await prisma.employee.findMany({ where: directoryWhere(ctx, params), orderBy: directoryOrder(params.sort), select: { id: true }, take: 20000 });
  const name = <T extends { id: string }>(xs: T[], f: (x: T) => string) => new Map(xs.map((x) => [x.id, f(x)]));
  const companyName = name(c.companies, (x) => x.name);
  const branchName = name(c.branches, (x) => x.name);
  const deptName = name(c.departments, (x) => x.name);
  const desigName = name(c.designations, (x) => x.name);
  const gradeName = name(c.grades, (x) => x.name);
  const etName = name(c.employmentTypes, (x) => x.name);
  const ccName = name(c.costCentres, (x) => x.code);
  const shiftName = name(c.shifts, (x) => x.code);
  const woName = name(c.weeklyOffs, (x) => x.name);
  const yn = (b: boolean) => (b ? "Yes" : "No");
  const a = ctx.actor;
  const rows: WCell[][] = [];
  for (const { id } of ids) {
    const e = c.byId.get(id);
    if (!e) continue;
    const mgr = e.reportingManagerId ? c.byId.get(e.reportingManagerId) : null;
    const bank = e.bankAccounts[0];
    const bankVis = fieldAccess(a, e.id, "bank");
    const plan = c.planBy.get(e.id);
    const v: Record<SheetKey, WCell> = {
      code: e.code,
      fullName: e.fullName,
      firstName: null,
      middleName: null,
      lastName: null,
      status: LABELS.status[e.status],
      gender: e.gender ? LABELS.gender[e.gender] : null,
      dateOfBirth: e.dateOfBirth,
      dateOfJoining: e.dateOfJoining,
      maritalStatus: e.maritalStatus ? LABELS.marital[e.maritalStatus] : null,
      fatherOrSpouseName: e.fatherOrSpouseName,
      bloodGroup: e.bloodGroup,
      mobile: e.mobile,
      workEmail: e.workEmail,
      personalEmail: e.personalEmail,
      company: companyName.get(e.legalEntityId) ?? null,
      branch: e.branchId ? (branchName.get(e.branchId) ?? null) : null,
      department: e.departmentId ? (deptName.get(e.departmentId) ?? null) : null,
      designation: e.designationId ? (desigName.get(e.designationId) ?? null) : null,
      grade: e.gradeId ? (gradeName.get(e.gradeId) ?? null) : null,
      employmentType: e.employmentTypeId ? (etName.get(e.employmentTypeId) ?? null) : null,
      costCentre: e.costCentreId ? (ccName.get(e.costCentreId) ?? null) : null,
      workMode: LABELS.workMode[e.workMode],
      reportingManager: mgr ? `${mgr.fullName} [${mgr.code}]` : null,
      biometricCode: e.biometricCode,
      attendanceSource: e.attendanceSource === "BIOMETRIC" ? "Biometric" : e.attendanceSource === "MOBILE" ? "Mobile app" : e.attendanceSource === "BOTH" ? "Both" : "As per branch",
      shift: plan?.shiftId ? (shiftName.get(plan.shiftId) ?? null) : null,
      weeklyOff: plan?.weeklyOffPatternId ? (woName.get(plan.weeklyOffPatternId) ?? null) : null,
      pan: fieldAccess(a, e.id, "pan") !== "none" && e.panLast4 ? maskPan(e.panLast4) : null,
      aadhaar: fieldAccess(a, e.id, "aadhaar") !== "none" && e.aadhaarLast4 ? maskAadhaar(e.aadhaarLast4) : null,
      uan: e.uan,
      pfMemberId: e.pfMemberId,
      esicIp: e.esicIp,
      pfApplicable: yn(e.pfApplicable),
      epsMember: yn(e.epsMember),
      esiApplicable: yn(e.esiApplicable),
      ptApplicable: yn(e.ptApplicable),
      paymentMode: (() => {
        const m = bank?.paymentMode ?? e.paymentMode ?? null;
        return m ? LABELS.paymentMode[m] : null;
      })(),
      bankHolderName: bankVis !== "none" ? (bank?.holderName ?? null) : null,
      bankName: bankVis !== "none" ? (bank?.bankName ?? null) : null,
      bankBranch: bankVis !== "none" ? (bank?.branchName ?? null) : null,
      bankAccountNumber: bankVis !== "none" && bank ? maskAccount(bank.accountLast4) : null,
      ifsc: bankVis !== "none" ? (bank?.ifsc ?? null) : null,
      accountType: bankVis !== "none" && bank ? LABELS.accountType[bank.accountType] : null,
      currentAddress: joinAddr(e.currentAddress),
      currentCity: addrPart(e.currentAddress, "city"),
      currentState: STATE_BY_CODE[addrPart(e.currentAddress, "stateCode")]?.name ?? addrPart(e.currentAddress, "stateCode"),
      currentPincode: addrPart(e.currentAddress, "pincode"),
      permanentAddress: joinAddr(e.permanentAddress),
      permanentCity: addrPart(e.permanentAddress, "city"),
      permanentState: STATE_BY_CODE[addrPart(e.permanentAddress, "stateCode")]?.name ?? addrPart(e.permanentAddress, "stateCode"),
      permanentPincode: addrPart(e.permanentAddress, "pincode"),
    };
    rows.push(SHEET_COLUMNS.map((col) => v[col.key]));
  }
  const file = writeWorkbook({
    title: "Employees",
    sheets: [{ name: "Employees", columns: sheetColumns(c), rows, blankRows: 500, freezeColumns: 2 }, instructionsSheet(c, "export")],
    lists: sheetLists(c),
  });
  await audit(ctx, "employee.export", "Employee", ctx.tenant.id, { after: { rows: rows.length, filters: params, format: "xlsx", masked: true } });
  return { file, count: rows.length };
}

// ─── Import: checking ─────────────────────────────────────────────────────

type Addr = Record<string, string>;
type Final = {
  fullName: string;
  status: EmployeeStatus;
  gender: Gender | null;
  dateOfBirth: string | null;
  dateOfJoining: string | null;
  maritalStatus: MaritalStatus | null;
  fatherOrSpouseName: string | null;
  bloodGroup: string | null;
  mobile: string | null;
  workEmail: string | null;
  personalEmail: string | null;
  legalEntityId: string;
  branchId: string | null;
  departmentId: string | null;
  designationId: string | null;
  gradeId: string | null;
  employmentTypeId: string | null;
  costCentreId: string | null;
  workMode: WorkMode;
  biometricCode: string | null;
  attendanceSource: AttendanceSource | null;
  aadhaarLast4: string | null;
  uan: string | null;
  pfMemberId: string | null;
  esicIp: string | null;
  pfApplicable: boolean;
  epsMember: boolean;
  esiApplicable: boolean;
  ptApplicable: boolean;
  paymentMode: PaymentMode | null;
  currentAddress: Addr | null;
  permanentAddress: Addr | null;
};

const PLAIN_FIELDS: (keyof Final)[] = [
  "fullName", "gender", "dateOfBirth", "maritalStatus", "fatherOrSpouseName", "bloodGroup", "mobile", "workEmail", "personalEmail",
  "attendanceSource", "aadhaarLast4", "uan", "pfMemberId", "esicIp", "pfApplicable", "epsMember", "esiApplicable", "ptApplicable", "paymentMode",
  "currentAddress", "permanentAddress",
];
const JOB_FIELDS = ["legalEntityId", "branchId", "departmentId", "designationId", "gradeId", "employmentTypeId", "costCentreId", "workMode"] as const;
const FIELD_LABEL: Record<string, string> = {
  fullName: label("fullName"), gender: label("gender"), dateOfBirth: label("dateOfBirth"), dateOfJoining: label("dateOfJoining"), maritalStatus: label("maritalStatus"),
  fatherOrSpouseName: label("fatherOrSpouseName"), bloodGroup: label("bloodGroup"), mobile: label("mobile"), workEmail: label("workEmail"), personalEmail: label("personalEmail"),
  legalEntityId: label("company"), branchId: label("branch"), departmentId: label("department"), designationId: label("designation"), gradeId: label("grade"),
  employmentTypeId: label("employmentType"), costCentreId: label("costCentre"), workMode: label("workMode"), reportingManager: label("reportingManager"),
  biometricCode: label("biometricCode"), attendanceSource: label("attendanceSource"), aadhaarLast4: label("aadhaar"), uan: label("uan"), pfMemberId: label("pfMemberId"),
  esicIp: label("esicIp"), pfApplicable: label("pfApplicable"), epsMember: label("epsMember"), esiApplicable: label("esiApplicable"), ptApplicable: label("ptApplicable"),
  paymentMode: label("paymentMode"), currentAddress: "Current address", permanentAddress: "Permanent address", pan: label("pan"), bank: "Bank details", shift: "Shift / weekly off", status: label("status"),
};

type BankPlan = { kind: "new" | "update"; holderName: string; account: string | null; ifsc: string; bankName: string | null; branchName: string | null; accountType: BankAccountType; paymentMode: PaymentMode };

export type RowAction = "create" | "update" | "unchanged" | "error";

type Plan = {
  row: number;
  code: string;
  name: string;
  action: RowAction;
  errors: string[];
  warnings: string[];
  changes: string[];
  existing?: Emp;
  final?: Final;
  /** Manager code as given (lower case match key), undefined = not given. */
  managerRaw?: string;
  managerCode?: string | null;
  managerId?: string | null;
  managerIsNewRow?: boolean;
  pan?: string;
  bank?: BankPlan;
  shift?: { shiftId: string; weeklyOffPatternId: string; validFrom: string; label: string };
  activate?: boolean;
  jobChanged?: boolean;
  jobChangeType?: JobChangeType;
  dojChanged?: boolean;
  bioChanged?: boolean;
  plainChanged?: (keyof Final)[];
};

type Values = Partial<Record<SheetKey, RCell>>;

function rowValues(table: SheetTable, cells: RCell[]): Values {
  const v: Values = {};
  table.keys.forEach((k, i) => {
    if (k) v[k] = cells[i] ?? null;
  });
  return v;
}

function addrFrom(v: Values, prefix: "current" | "permanent", existing: unknown, errors: string[]): Addr | null | undefined {
  const line = cellText(v[`${prefix}Address` as SheetKey]);
  const city = cellText(v[`${prefix}City` as SheetKey]);
  const state = cellText(v[`${prefix}State` as SheetKey]);
  const pin = cellText(v[`${prefix}Pincode` as SheetKey]);
  if (!line && !city && !state && !pin) return undefined;
  const out: Addr = {};
  for (const [k, x] of Object.entries((existing ?? {}) as Record<string, unknown>)) if (typeof x === "string" && x.trim()) out[k] = x;
  const name = prefix === "current" ? "Current" : "Permanent";
  if (line && line !== joinAddr(existing)) {
    if (line.length > 240) errors.push(`${name} address is longer than 240 characters`);
    else if (line.length <= 120) {
      out.line1 = line;
      delete out.line2;
    } else {
      const cut = Math.max(line.lastIndexOf(",", 120), line.lastIndexOf(" ", 120));
      const at = cut > 40 ? cut : 120;
      out.line1 = line.slice(0, at).replace(/[,\s]+$/, "");
      out.line2 = line.slice(at).replace(/^[,\s]+/, "").slice(0, 120);
    }
  }
  if (city) {
    if (city.length > 60) errors.push(`${name} city is longer than 60 characters`);
    else out.city = city;
  }
  if (state) {
    const code = parseState(state);
    if (!code) errors.push(`${name} state "${state}" isn't an Indian state or union territory`);
    else out.stateCode = code;
  }
  if (pin) {
    const p = digitsOf(pin);
    if (!PATTERNS.pincode.test(p)) errors.push(`${name} PIN "${pin}" should be 6 digits and can't start with 0`);
    else out.pincode = p;
  }
  return Object.keys(out).length ? out : null;
}

type Seen = Map<string, string>; // value → code of the first row that used it

function checkRow(c: Ctx, table: SheetTable, r: { rowNumber: number; cells: RCell[] }, seen: Record<"code" | "mobile" | "email" | "uan" | "bio" | "pan", Seen>): Plan {
  const v = rowValues(table, r.cells);
  const errors: string[] = [];
  const warnings: string[] = [];
  const txt = (k: SheetKey) => cellText(v[k]);

  const code = txt("code");
  const plan: Plan = { row: r.rowNumber, code, name: "", action: "error", errors, warnings, changes: [] };
  if (!code) {
    errors.push("Employee ID is missing");
    plan.name = txt("fullName");
    return plan;
  }
  if (!CODE_RE.test(code)) errors.push(`Employee ID "${code}" can use letters, digits, - _ or / (up to 20)`);
  const codeKey = code.toLowerCase();
  if (seen.code.has(codeKey)) {
    errors.push(`Employee ID ${code} is in this sheet twice (also row ${seen.code.get(codeKey)})`);
    return plan;
  }
  seen.code.set(codeKey, String(r.rowNumber));

  const existing = c.byCode.get(codeKey);
  plan.existing = existing;
  if (existing && existing.status === "EXITED") {
    plan.name = existing.fullName;
    warnings.push(`${existing.fullName} has exited, so this row is skipped. Exited records can't be changed by import`);
    plan.action = "unchanged";
    return plan;
  }
  const isNew = !existing;

  // Name
  let fullName = txt("fullName");
  if (!fullName) fullName = [txt("firstName"), txt("middleName"), txt("lastName")].filter(Boolean).join(" ");
  if (fullName && (fullName.length < 2 || fullName.length > 120)) errors.push("Full name should be 2 to 120 characters");
  plan.name = fullName || existing?.fullName || "";

  // Lookups
  const findRef = <T extends Ref>(key: SheetKey, idx: NameIndex<T>, what: string, current: string | null | undefined): T | null | undefined => {
    const s = txt(key);
    if (!s) return undefined;
    const { hit, ambiguous } = idx.find(s);
    if (!hit) {
      errors.push(`${what} "${s}" isn't in Master data. Pick it from the drop-down, or add it in Master data first`);
      return null;
    }
    if (ambiguous) warnings.push(`More than one ${what.toLowerCase()} is called "${s}"; we used the first one`);
    if (!hit.isActive && hit.id !== current) {
      errors.push(`${what} "${hit.name}" is inactive`);
      return null;
    }
    return hit;
  };
  const company = findRef("company", c.company, "Company", existing?.legalEntityId);
  const branch = findRef("branch", c.branch, "Branch or site", existing?.branchId);
  const department = findRef("department", c.department, "Department", existing?.departmentId);
  const designation = findRef("designation", c.designation, "Designation", existing?.designationId);
  const grade = findRef("grade", c.grade, "Grade", existing?.gradeId);
  const et = findRef("employmentType", c.employmentType, "Employment type", existing?.employmentTypeId);
  const cc = findRef("costCentre", c.costCentre, "Cost centre", existing?.costCentreId);

  // Choices
  const choice = <T extends string>(key: SheetKey, options: Record<T, string[]>, allowed: string): T | undefined => {
    const s = txt(key);
    if (!s) return undefined;
    const p = pick(s, options);
    if (!p) errors.push(`${label(key)} "${s}" should be ${allowed}`);
    return p ?? undefined;
  };
  const yesNo = (key: SheetKey): boolean | undefined => {
    const s = txt(key);
    if (!s) return undefined;
    const b = parseYesNo(s);
    if (b === null) errors.push(`${label(key)} "${s}" should be Yes or No`);
    return b ?? undefined;
  };
  const date = (key: SheetKey): string | undefined => {
    const raw = v[key];
    if (raw === null || raw === undefined || cellText(raw) === "") return undefined;
    const d = parseDate(raw);
    if (!d) errors.push(`${label(key)} "${cellText(raw)}" isn't a date. Use a date like 01-Apr-2024`);
    return d ?? undefined;
  };
  const numText = (key: SheetKey): string => {
    if (lostDigits(v[key])) {
      errors.push(`${label(key)} lost digits in Excel (it shows as a rounded number). Format the column as Text and type it again`);
      return "";
    }
    return txt(key);
  };

  const gender = choice("gender", GENDER_NAMES, "Male, Female or Other");
  const marital = choice("maritalStatus", MARITAL_NAMES, "Single, Married, Divorced or Widowed");
  const workMode = choice("workMode", WORK_MODE_NAMES, "Office, On site or Field");
  const payMode = choice("paymentMode", PAYMENT_MODE_NAMES, "Bank transfer, Cheque or Cash");
  const accType = choice("accountType", ACCOUNT_TYPE_NAMES, "Savings, Current or Salary");
  const attSrc = choice("attendanceSource", ATTENDANCE_NAMES, "As per branch, Biometric, Mobile app or Both");
  const status = choice("status", STATUS_NAMES, "Active or Draft");
  const dob = date("dateOfBirth");
  const doj = date("dateOfJoining");
  const pf = yesNo("pfApplicable");
  const eps = yesNo("epsMember");
  const esi = yesNo("esiApplicable");
  const pt = yesNo("ptApplicable");

  let blood = txt("bloodGroup");
  if (blood) {
    const b = blood.toUpperCase().replace(/\s+/g, "").replace(/VE$/, "").replace(/POSITIVE$/, "+").replace(/NEGATIVE$/, "-");
    const hit = BLOOD_GROUPS.find((x) => x === b);
    if (!hit) errors.push(`Blood group "${blood}" should be one of ${BLOOD_GROUPS.join(", ")}`);
    blood = hit ?? "";
  }

  const father = txt("fatherOrSpouseName");
  if (father.length > 120) errors.push("Father or spouse name is longer than 120 characters");

  // Contact
  let mobile = numText("mobile");
  if (mobile) {
    mobile = normMobile(mobile);
    if (!PATTERNS.mobile.test(mobile)) errors.push(`Mobile "${txt("mobile")}" should be 10 digits starting with 6, 7, 8 or 9`);
  }
  const workEmail = txt("workEmail").toLowerCase();
  if (workEmail && (!EMAIL_RE.test(workEmail) || workEmail.length > 120)) errors.push(`Work email "${workEmail}" isn't a valid email address`);
  const personalEmail = txt("personalEmail").toLowerCase();
  if (personalEmail && (!EMAIL_RE.test(personalEmail) || personalEmail.length > 120)) errors.push(`Personal email "${personalEmail}" isn't a valid email address`);

  // Statutory
  let pan = txt("pan").toUpperCase().replace(/\s/g, "");
  if (pan && isMasked(pan)) pan = "";
  if (pan && !PATTERNS.pan.test(pan)) errors.push(`PAN "${pan}" should look like ABCDE1234F`);
  let aadhaar = numText("aadhaar");
  if (aadhaar && isMasked(aadhaar)) aadhaar = "";
  if (aadhaar) {
    const d = digitsOf(aadhaar);
    if (/^\d{12}$/.test(d) || /^\d{4}$/.test(d)) aadhaar = d.slice(-4);
    else {
      errors.push("Aadhaar should be 12 digits, or just the last 4");
      aadhaar = "";
    }
  }
  const uan = digitsOf(numText("uan"));
  if (uan && !PATTERNS.uan.test(uan)) errors.push(`UAN "${txt("uan")}" should be 12 digits`);
  const pfMemberId = txt("pfMemberId").toUpperCase();
  if (pfMemberId.length > 30) errors.push("PF member ID is longer than 30 characters");
  const esic = digitsOf(numText("esicIp"));
  if (esic && !PATTERNS.esic.test(esic)) errors.push(`ESIC IP number "${txt("esicIp")}" should be 10 digits (or 17)`);

  // Machine ID
  const bio = numText("biometricCode");
  if (bio && !BIO_RE.test(bio)) errors.push(`Machine ID "${bio}" can use letters and digits only (up to 20)`);

  // Required for new people
  if (isNew) {
    const missing: string[] = [];
    if (!fullName) missing.push(label("fullName"));
    if (!doj && !errors.some((e) => e.startsWith(label("dateOfJoining")))) missing.push(label("dateOfJoining"));
    if (branch === undefined) missing.push(label("branch"));
    if (department === undefined) missing.push(label("department"));
    if (designation === undefined) missing.push(label("designation"));
    if (et === undefined) missing.push(label("employmentType"));
    if (missing.length) errors.push(`New person: add ${missing.join(", ")}`);
    if (status && status !== "ACTIVE" && status !== "DRAFT") errors.push("A new person's status can be Active or Draft");
  }

  // Company and branch must agree.
  let legalEntityId = existing?.legalEntityId ?? "";
  const branchId = branch ? branch.id : (existing?.branchId ?? null);
  const branchRow = branchId ? c.branches.find((b) => b.id === branchId) : undefined;
  if (company) legalEntityId = company.id;
  else if (branch && branchRow) legalEntityId = branchRow.legalEntityId;
  if (!legalEntityId) legalEntityId = c.companies.find((x) => x.isDefault && x.isActive)?.id ?? c.companies.find((x) => x.isActive)?.id ?? "";
  if (company && branchRow && branchRow.legalEntityId !== company.id) errors.push(`Branch "${branchRow.name}" belongs to another company`);
  if (!legalEntityId) errors.push("Add a company in Organization first");

  // Dates
  const finalDoj = doj ?? fmt(existing?.dateOfJoining) ?? null;
  const finalDob = dob ?? fmt(existing?.dateOfBirth) ?? null;
  if (finalDob && finalDoj && finalDob >= finalDoj) errors.push("Date of birth must be before the joining date");
  if (finalDob && finalDoj) {
    const age = (dayDate(finalDoj).getTime() - dayDate(finalDob).getTime()) / (365.25 * 86_400_000);
    if (age < 14) errors.push("They'd be under 14 on the joining date. Check the date of birth");
    else if (age < 18) warnings.push("They'd be under 18 on the joining date");
  }
  const dojChanged = !!existing && !!doj && doj !== fmt(existing.dateOfJoining);
  if (dojChanged && c.hasJobChanges.has(existing!.id)) errors.push("The joining date can't change after job changes were recorded. Correct it on the profile");

  // Duplicates against the app and earlier rows
  const dup = (kind: keyof typeof seen, value: string, ownerMap: Map<string, Emp>, what: string) => {
    if (!value) return;
    const key = value.toLowerCase();
    const o = ownerMap.get(key) ?? ownerMap.get(value);
    if (o && o.code.toLowerCase() !== codeKey) errors.push(`${what} ${value} already belongs to ${o.fullName} (${o.code}${o.status === "EXITED" ? ", exited" : ""})`);
    const prev = seen[kind].get(key);
    if (prev && prev !== code) errors.push(`${what} ${value} is also used by ${prev} in this sheet`);
    else if (!prev) seen[kind].set(key, code);
  };
  if (mobile && mobile !== existing?.mobile) dup("mobile", mobile, c.mobileOwner, "Mobile");
  if (workEmail && workEmail !== existing?.workEmail?.toLowerCase()) dup("email", workEmail, c.emailOwner, "Work email");
  if (uan && uan !== existing?.uan) dup("uan", uan, c.uanOwner, "UAN");
  if (bio && bio.toLowerCase() !== existing?.biometricCode?.toLowerCase()) dup("bio", bio, c.bioOwner, "Machine ID");
  if (pan && pan !== (existing ? c.panOf.get(existing.id) : undefined)) dup("pan", pan, c.panOwner, "PAN");

  // Final state
  const etRow = et ? c.employmentTypes.find((x) => x.id === et.id) : existing?.employmentTypeId ? c.employmentTypes.find((x) => x.id === existing.employmentTypeId) : undefined;
  const designationId = designation ? designation.id : (existing?.designationId ?? null);
  const desigRow = designationId ? c.designations.find((x) => x.id === designationId) : undefined;
  const departmentId = department ? department.id : (existing?.departmentId ?? null);
  const deptRow = departmentId ? c.departments.find((x) => x.id === departmentId) : undefined;
  const final: Final = {
    fullName: fullName || existing?.fullName || "",
    status: existing ? existing.status : (status === "DRAFT" ? "DRAFT" : "ACTIVE"),
    gender: gender ?? existing?.gender ?? null,
    dateOfBirth: finalDob,
    dateOfJoining: finalDoj,
    maritalStatus: marital ?? existing?.maritalStatus ?? null,
    fatherOrSpouseName: father || existing?.fatherOrSpouseName || null,
    bloodGroup: blood || existing?.bloodGroup || null,
    mobile: mobile || existing?.mobile || null,
    workEmail: workEmail || existing?.workEmail || null,
    personalEmail: personalEmail || existing?.personalEmail || null,
    legalEntityId,
    branchId,
    departmentId,
    designationId,
    gradeId: grade ? grade.id : existing ? existing.gradeId : (desigRow?.defaultGradeId ?? null),
    employmentTypeId: et ? et.id : (existing?.employmentTypeId ?? null),
    costCentreId: cc ? cc.id : existing ? existing.costCentreId : (deptRow?.costCentreId ?? null),
    workMode: workMode ?? existing?.workMode ?? "OFFICE",
    biometricCode: bio || existing?.biometricCode || null,
    attendanceSource: attSrc === undefined ? (existing?.attendanceSource ?? null) : attSrc === "BRANCH" ? null : attSrc,
    aadhaarLast4: aadhaar || existing?.aadhaarLast4 || null,
    uan: uan || existing?.uan || null,
    pfMemberId: pfMemberId || existing?.pfMemberId || null,
    esicIp: esic || existing?.esicIp || null,
    pfApplicable: pf ?? existing?.pfApplicable ?? etRow?.pfDefault ?? true,
    epsMember: eps ?? existing?.epsMember ?? true,
    esiApplicable: esi ?? existing?.esiApplicable ?? etRow?.esiDefault ?? false,
    ptApplicable: pt ?? existing?.ptApplicable ?? true,
    // Saying the mode they're already paid by (often from the bank account) isn't a change.
    paymentMode: payMode && (!existing || payMode !== (existing.bankAccounts[0]?.paymentMode ?? existing.paymentMode ?? "BANK_TRANSFER")) ? payMode : (existing?.paymentMode ?? null),
    currentAddress: (() => {
      const a = addrFrom(v, "current", existing?.currentAddress, errors);
      return a === undefined ? ((existing?.currentAddress as Addr | null) ?? null) : a;
    })(),
    permanentAddress: (() => {
      const a = addrFrom(v, "permanent", existing?.permanentAddress, errors);
      return a === undefined ? ((existing?.permanentAddress as Addr | null) ?? null) : a;
    })(),
  };
  plan.final = final;
  if (pan && pan !== (existing ? c.panOf.get(existing.id) : undefined)) plan.pan = pan;

  // Status changes on existing people: only Draft → Active.
  if (existing && status && status !== existing.status) {
    if (status === "ACTIVE" && (existing.status === "DRAFT" || existing.status === "INVITED")) {
      const missing = [!final.branchId && "branch", !final.departmentId && "department", !final.designationId && "designation", !final.employmentTypeId && "employment type", !final.dateOfJoining && "date of joining"].filter(Boolean);
      if (missing.length) errors.push(`Add the ${missing.join(", ")} before making them Active`);
      else {
        plan.activate = true;
        final.status = "ACTIVE";
      }
    } else warnings.push(`Status stays ${LABELS.status[existing.status]}. Exits, notice and other status changes are done on the profile`);
  }

  // Manager (resolved against the whole sheet later)
  const mgr = txt("reportingManager");
  if (mgr) plan.managerRaw = mgr;

  // Bank
  const bankGiven = ["bankHolderName", "bankName", "bankBranch", "bankAccountNumber", "ifsc", "accountType"].some((k) => txt(k as SheetKey));
  if ((bankGiven || payMode) && !c.canBank) {
    if (bankGiven) warnings.push("Bank details were skipped: your role doesn't include bank details");
  } else if (bankGiven || payMode) {
    const cur = existing?.bankAccounts[0];
    let account = numText("bankAccountNumber").replace(/\s/g, "");
    if (account && isMasked(account)) account = "";
    if (account && !PATTERNS.bankAccount.test(account)) {
      errors.push(`Account number "${account}" should be 9 to 18 digits`);
      account = "";
    }
    const ifsc = txt("ifsc").toUpperCase().replace(/\s/g, "");
    if (ifsc && !PATTERNS.ifsc.test(ifsc)) errors.push(`IFSC "${ifsc}" should be 11 characters like SBIN0001234 (5th character 0)`);
    const holder = txt("bankHolderName");
    if (holder.length > 120) errors.push("Account holder is longer than 120 characters");
    const bankName = txt("bankName");
    const bankBranch = txt("bankBranch");
    if (bankName.length > 80 || bankBranch.length > 80) errors.push("Bank name and bank branch can be up to 80 characters");
    let curNumber: string | null = null;
    if (cur && account) {
      try {
        curNumber = decryptField(cur.accountNumberEnc);
      } catch {
        curNumber = null;
      }
    }
    const numberChanged = !!account && account !== curNumber;
    const ifscChanged = !!ifsc && !!cur && ifsc !== cur.ifsc;
    const mode: PaymentMode = payMode ?? existing?.paymentMode ?? cur?.paymentMode ?? "BANK_TRANSFER";
    if (!cur || numberChanged || ifscChanged) {
      if (account || (cur && ifscChanged)) {
        const finalIfsc = ifsc || cur?.ifsc || "";
        const finalAccount = account || curNumber || (cur ? (() => { try { return decryptField(cur.accountNumberEnc); } catch { return null; } })() : null);
        if (!finalIfsc) errors.push("Add the IFSC for the bank account");
        else if (!finalAccount) errors.push("Add the account number for the new bank details");
        else
          plan.bank = {
            kind: "new",
            holderName: holder || cur?.holderName || final.fullName,
            account: finalAccount,
            ifsc: finalIfsc,
            bankName: bankName || cur?.bankName || null,
            branchName: bankBranch || cur?.branchName || null,
            accountType: accType ?? cur?.accountType ?? "SAVINGS",
            paymentMode: mode,
          };
      } else if (bankGiven && !cur) {
        warnings.push("Bank details were skipped: add the account number and IFSC to save a bank account");
      }
    } else if (cur) {
      const next = {
        holderName: holder || cur.holderName,
        bankName: bankName || cur.bankName,
        branchName: bankBranch || cur.branchName,
        accountType: accType ?? cur.accountType,
        paymentMode: mode,
      };
      if (next.holderName !== cur.holderName || next.bankName !== cur.bankName || next.branchName !== cur.branchName || next.accountType !== cur.accountType || next.paymentMode !== cur.paymentMode)
        plan.bank = { kind: "update", ...next, account: null, ifsc: cur.ifsc };
    }
  }
  if (isNew && !plan.bank && (final.paymentMode ?? "BANK_TRANSFER") === "BANK_TRANSFER" && !errors.length)
    warnings.push("No bank account yet. Payroll will flag them until you add one, or set Salary paid by to Cash or Cheque");

  // Shift and weekly off
  const shiftTxt = txt("shift");
  const woTxt = txt("weeklyOff");
  if ((shiftTxt || woTxt) && !c.canShift) warnings.push("Shift was skipped: your role can't assign shifts");
  else if (shiftTxt || woTxt) {
    const cur = existing ? c.planBy.get(existing.id) : undefined;
    const shift = shiftTxt ? c.shift.find(shiftTxt).hit : cur?.shiftId ? c.shifts.find((s) => s.id === cur.shiftId) : undefined;
    const wo = woTxt ? c.weeklyOff.find(woTxt).hit : cur?.weeklyOffPatternId ? c.weeklyOffs.find((w) => w.id === cur.weeklyOffPatternId) : (c.defaultWeeklyOff ?? undefined);
    if (shiftTxt && !shift) errors.push(`Shift "${shiftTxt}" isn't in Shifts`);
    else if (shift && !shift.isActive) errors.push(`Shift "${shift.code}" is inactive`);
    else if (woTxt && !wo) errors.push(`Weekly off "${woTxt}" isn't a weekly-off pattern in Shifts`);
    else if (wo && !wo.isActive) errors.push(`Weekly off "${wo.name}" is inactive`);
    else if (!shift) errors.push("Add a shift with the weekly off");
    else if (!wo) errors.push("Add a weekly off with the shift (no default pattern is set in Shifts)");
    else if (!cur || cur.shiftId !== shift.id || cur.weeklyOffPatternId !== wo.id) {
      if (final.status === "DRAFT") warnings.push("Shift isn't set for Draft people. Assign it in Shifts after making them Active");
      else {
        const from = final.dateOfJoining && final.dateOfJoining > c.today ? final.dateOfJoining : c.today;
        plan.shift = { shiftId: shift.id, weeklyOffPatternId: wo.id, validFrom: from, label: shift.code };
      }
    }
  }

  // What changes
  if (existing) {
    const before: Record<string, unknown> = {
      ...existing,
      dateOfBirth: fmt(existing.dateOfBirth),
      currentAddress: existing.currentAddress ?? null,
      permanentAddress: existing.permanentAddress ?? null,
    };
    plan.plainChanged = PLAIN_FIELDS.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(final[k] ?? null));
    const jobChanged = JOB_FIELDS.filter((k) => (existing[k] ?? null) !== (final[k] ?? null));
    plan.jobChanged = jobChanged.length > 0;
    plan.jobChangeType = jobChanged.includes("designationId") || jobChanged.includes("gradeId") ? "REDESIGNATION" : jobChanged.includes("employmentTypeId") ? "TYPE_CHANGE" : "TRANSFER";
    plan.dojChanged = dojChanged;
    plan.bioChanged = (final.biometricCode ?? null) !== (existing.biometricCode ?? null);
    plan.changes = [
      ...plan.plainChanged.map((k) => FIELD_LABEL[k]),
      ...jobChanged.map((k) => FIELD_LABEL[k]),
      ...(dojChanged ? [FIELD_LABEL.dateOfJoining] : []),
      ...(plan.bioChanged ? [FIELD_LABEL.biometricCode] : []),
      ...(plan.pan ? [FIELD_LABEL.pan] : []),
      ...(plan.bank ? [FIELD_LABEL.bank] : []),
      ...(plan.shift ? [FIELD_LABEL.shift] : []),
      ...(plan.activate ? ["Made Active"] : []),
    ];
  }
  return plan;
}

/** Managers: resolve codes against the app and the sheet, then check for loops. */
function resolveManagers(c: Ctx, plans: Plan[]) {
  // The first row with a code is the one that counts; later copies are errors.
  const byCode = new Map<string, Plan>();
  for (const p of plans) if (p.code && !byCode.has(p.code.toLowerCase())) byCode.set(p.code.toLowerCase(), p);
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    for (const p of plans) {
      if (!p.managerRaw || p.errors.length) continue;
      const code = managerCodeOf(p.managerRaw).toLowerCase();
      const fail = (msg: string) => {
        p.errors.push(msg);
        changed = true;
      };
      if (code === p.code.toLowerCase()) {
        fail("Someone can't report to themselves");
        continue;
      }
      const inSheet = byCode.get(code);
      const inApp = c.byCode.get(code);
      if (inSheet && !inApp) {
        if (inSheet.errors.length) fail(`Manager ${inSheet.code} is a new person in row ${inSheet.row}, which has problems`);
        else if (inSheet.final?.status !== "ACTIVE") fail(`Manager ${inSheet.code} is added as Draft in row ${inSheet.row}, so they can't be a manager yet`);
        else {
          p.managerCode = inSheet.code;
          p.managerIsNewRow = true;
        }
        continue;
      }
      let mgr = inApp;
      if (!mgr) {
        const byName = c.liveByName.get(normName(p.managerRaw.replace(/\[[^\]]*\]\s*$/, "")));
        if (byName) {
          mgr = byName;
          p.warnings.push(`Manager matched by name: ${byName.fullName} (${byName.code})`);
        }
      }
      if (!mgr) {
        fail(`Reporting manager "${p.managerRaw}" isn't an employee. Pick from the drop-down or type their Employee ID`);
        continue;
      }
      const finalStatus = inSheet?.activate ? "ACTIVE" : mgr.status;
      if (!LIVE.includes(finalStatus)) {
        fail(`${mgr.fullName} (${mgr.code}) is ${LABELS.status[mgr.status].toLowerCase()}, so they can't be a manager`);
        continue;
      }
      p.managerCode = mgr.code;
      p.managerId = mgr.id;
    }
    if (!changed) break;
  }
  // Loops: the app's lines with the sheet's changes on top.
  const up = new Map<string, string>();
  for (const e of c.emps) {
    if (e.status === "EXITED" || !e.reportingManagerId) continue;
    const m = c.byId.get(e.reportingManagerId);
    if (m) up.set(e.code.toLowerCase(), m.code.toLowerCase());
  }
  for (const p of plans) if (!p.errors.length && p.managerCode) up.set(p.code.toLowerCase(), p.managerCode.toLowerCase());
  for (const p of plans) {
    if (p.errors.length || !p.managerCode) continue;
    const start = p.code.toLowerCase();
    let at = p.managerCode.toLowerCase();
    for (let i = 0; i < 20000 && at; i++) {
      if (at === start) {
        p.errors.push(`Reporting to ${p.managerCode} would make a reporting loop (${p.managerCode} reports to ${p.code}, directly or through others)`);
        break;
      }
      at = up.get(at) ?? "";
    }
  }
}

/** Saving order: a new manager is saved before the people who report to them. */
function saveOrder(plans: Plan[]): number[] {
  const todo = plans.filter((p) => p.action === "create" || p.action === "update");
  const byCode = new Map(todo.map((p) => [p.code.toLowerCase(), p]));
  const done = new Set<Plan>();
  const out: number[] = [];
  const visit = (p: Plan, depth: number) => {
    if (done.has(p) || depth > 20000) return;
    done.add(p);
    if (p.managerIsNewRow && p.managerCode) {
      const m = byCode.get(p.managerCode.toLowerCase());
      if (m) visit(m, depth + 1);
    }
    out.push(p.row);
  };
  for (const p of todo) visit(p, 0);
  return out;
}

export type ImportRowView = { row: number; code: string; name: string; action: RowAction; errors: string[]; warnings: string[]; changes: string[] };
export type ImportCheck = {
  fileName: string;
  sheetName: string;
  total: number;
  counts: { create: number; update: number; unchanged: number; error: number; warning: number };
  unknownHeaders: string[];
  missingColumns: string[];
  rows: ImportRowView[];
  /** Rows to save, in saving order. */
  order: number[];
  chunk: number;
};

async function analyse(ctx: AppContext, buf: Buffer, fileName: string) {
  need(ctx, "employee.manage");
  let sheets;
  try {
    sheets = readWorkbook(buf, fileName);
  } catch (e) {
    if (e instanceof SheetReadError) throw new SheetError(e.message);
    throw e;
  }
  const table = findTable(sheets);
  if (!table) throw new SheetError("We couldn't find the header row. The sheet needs an \"Employee ID\" column; start from the template.");
  if (table.rows.length > MAX_IMPORT_ROWS) throw new SheetError(`This sheet has ${table.rows.length.toLocaleString("en-IN")} rows. Import up to ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} at a time.`);
  if (!table.rows.length) throw new SheetError("The sheet has no rows to import under the header.");
  const c = await loadContext(ctx);
  const seen = { code: new Map(), mobile: new Map(), email: new Map(), uan: new Map(), bio: new Map(), pan: new Map() } as Record<"code" | "mobile" | "email" | "uan" | "bio" | "pan", Seen>;
  const plans = table.rows.map((r) => checkRow(c, table, r, seen));
  resolveManagers(c, plans);
  for (const p of plans) {
    if (p.errors.length) p.action = "error";
    else if (p.existing && !p.final) p.action = "unchanged";
    else if (!p.existing) p.action = "create";
    else {
      const mgrChanged = p.managerCode !== undefined && (p.managerId ?? null) !== (p.existing.reportingManagerId ?? null) || (p.managerIsNewRow ?? false);
      if (mgrChanged) {
        p.jobChanged = true;
        if (!p.changes.includes(FIELD_LABEL.reportingManager)) p.changes.push(FIELD_LABEL.reportingManager);
        if (p.jobChangeType === "TRANSFER" && !JOB_FIELDS.some((k) => (p.existing![k] ?? null) !== (p.final![k] ?? null))) p.jobChangeType = "MANAGER_CHANGE";
      }
      p.action = p.changes.length ? "update" : "unchanged";
    }
  }
  const present = new Set(table.keys.filter(Boolean));
  const missingColumns = SHEET_COLUMNS.filter((col) => col.required && !present.has(col.key) && !(col.key === "fullName" && present.has("firstName"))).map((col) => col.header);
  return { c, table, plans, missingColumns };
}

export async function checkImport(ctx: AppContext, buf: Buffer, fileName: string): Promise<ImportCheck> {
  const { table, plans, missingColumns } = await analyse(ctx, buf, fileName);
  const count = (a: RowAction) => plans.filter((p) => p.action === a).length;
  const view = (p: Plan): ImportRowView => ({ row: p.row, code: p.code, name: p.name, action: p.action, errors: p.errors, warnings: p.warnings, changes: p.changes });
  return {
    fileName,
    sheetName: table.sheetName,
    total: plans.length,
    counts: { create: count("create"), update: count("update"), unchanged: count("unchanged"), error: count("error"), warning: plans.filter((p) => p.warnings.length && p.action !== "error").length },
    unknownHeaders: unknownHeaders(table),
    missingColumns,
    // Unchanged rows without notes aren't worth listing.
    rows: plans.filter((p) => p.action !== "unchanged" || p.warnings.length).map(view),
    order: saveOrder(plans),
    chunk: IMPORT_CHUNK,
  };
}

// ─── Import: saving ───────────────────────────────────────────────────────

export type ImportSaveResult = { created: number; updated: number; skipped: number; failed: { row: number; code: string; error: string }[]; notes: string[] };

function friendlyError(e: unknown): string {
  if (e instanceof IdentityConflict) return e.message;
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return "Another employee already uses one of these values (Employee ID, Machine ID or similar)";
  console.error("[employee-import]", e);
  return "We couldn't save this row just now. Try importing again";
}

function plainData(f: Final, keys: (keyof Final)[]): Prisma.EmployeeUncheckedUpdateInput {
  const d: Record<string, unknown> = {};
  for (const k of keys) {
    const v = f[k];
    if (k === "dateOfBirth") d[k] = v ? dayDate(v as string) : null;
    else if (k === "currentAddress" || k === "permanentAddress") d[k] = v ? (v as Prisma.InputJsonValue) : Prisma.DbNull;
    else d[k] = v;
  }
  return d as Prisma.EmployeeUncheckedUpdateInput;
}

const auditSafe = (f: Partial<Final>, keys: (keyof Final)[]) => Object.fromEntries(keys.map((k) => [k, f[k] ?? null]));

async function saveCreate(ctx: AppContext, c: Ctx, p: Plan, idByCode: Map<string, string>) {
  const f = p.final!;
  const et = c.employmentTypes.find((x) => x.id === f.employmentTypeId)!;
  const doj = dayDate(f.dateOfJoining!);
  const onProbation = et.defaultProbationMonths > 0;
  const managerId = p.managerCode ? (p.managerId ?? idByCode.get(p.managerCode.toLowerCase()) ?? null) : null;
  if (p.managerCode && !managerId) throw new Error(`Manager ${p.managerCode} isn't saved yet`);
  const created = await prisma.$transaction(
    async (tx) => {
      const emp = await tx.employee.create({
        data: {
          tenantId: c.t,
          code: p.code,
          biometricCode: f.biometricCode,
          attendanceSource: f.attendanceSource,
          fullName: f.fullName,
          gender: f.gender,
          dateOfBirth: f.dateOfBirth ? dayDate(f.dateOfBirth) : null,
          maritalStatus: f.maritalStatus,
          fatherOrSpouseName: f.fatherOrSpouseName,
          bloodGroup: f.bloodGroup,
          mobile: f.mobile,
          workEmail: f.workEmail,
          personalEmail: f.personalEmail,
          currentAddress: f.currentAddress ?? Prisma.DbNull,
          permanentAddress: f.permanentAddress ?? Prisma.DbNull,
          dateOfJoining: doj,
          legalEntityId: f.legalEntityId,
          branchId: f.branchId,
          departmentId: f.departmentId,
          designationId: f.designationId,
          gradeId: f.gradeId,
          employmentTypeId: f.employmentTypeId,
          costCentreId: f.costCentreId,
          workMode: f.workMode,
          reportingManagerId: managerId,
          probationStatus: onProbation ? "ON_PROBATION" : "NOT_APPLICABLE",
          confirmationDueDate: onProbation ? addMonths(doj, et.defaultProbationMonths) : null,
          noticeDays: et.noticeDays,
          panEnc: p.pan ? encryptField(p.pan) : null,
          panLast4: p.pan ? last4(p.pan) : null,
          aadhaarLast4: f.aadhaarLast4,
          uan: f.uan,
          pfMemberId: f.pfMemberId,
          esicIp: f.esicIp,
          pfApplicable: f.pfApplicable,
          epsMember: f.epsMember,
          esiApplicable: f.esiApplicable,
          ptApplicable: f.ptApplicable,
          paymentMode: f.paymentMode,
          status: f.status,
        },
      });
      if (f.biometricCode) await openFirstIdentity(tx, c.t, emp.id, f.biometricCode, doj);
      if (p.bank?.account) {
        await tx.employeeBankAccount.create({
          data: {
            employeeId: emp.id,
            holderName: p.bank.holderName,
            accountNumberEnc: encryptField(p.bank.account),
            accountLast4: last4(p.bank.account),
            ifsc: p.bank.ifsc,
            bankName: p.bank.bankName,
            branchName: p.bank.branchName,
            accountType: p.bank.accountType,
            paymentMode: p.bank.paymentMode,
            effectiveFrom: doj,
            isCurrent: true,
          },
        });
      }
      await tx.employeeJob.create({
        data: {
          tenantId: c.t,
          employeeId: emp.id,
          effectiveFrom: doj,
          changeType: "JOIN",
          legalEntityId: emp.legalEntityId,
          branchId: emp.branchId,
          departmentId: emp.departmentId,
          designationId: emp.designationId,
          gradeId: emp.gradeId,
          employmentTypeId: emp.employmentTypeId,
          costCentreId: emp.costCentreId,
          reportingManagerId: emp.reportingManagerId,
          workMode: emp.workMode,
          reason: "Imported from Excel",
          createdById: ctx.user.id,
        },
      });
      return emp;
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  idByCode.set(p.code.toLowerCase(), created.id);
  await audit(ctx, "employee.import.create", "Employee", created.id, {
    after: {
      code: created.code,
      ...auditSafe(f, ["fullName", "status", "dateOfJoining", "legalEntityId", "branchId", "departmentId", "designationId", "employmentTypeId", "biometricCode", "aadhaarLast4", "uan"]),
      reportingManagerId: managerId,
      panLast4: created.panLast4,
      bankAccountLast4: p.bank?.account ? last4(p.bank.account) : null,
    },
  });
  return created.id;
}

async function saveUpdate(ctx: AppContext, c: Ctx, p: Plan, idByCode: Map<string, string>) {
  const e = p.existing!;
  const f = p.final!;
  const managerId = p.managerCode !== undefined && p.managerCode !== null ? (p.managerId ?? idByCode.get(p.managerCode.toLowerCase()) ?? null) : e.reportingManagerId;
  if (p.managerCode && !managerId) throw new Error(`Manager ${p.managerCode} isn't saved yet`);
  const plain = p.plainChanged ?? [];
  const data: Prisma.EmployeeUncheckedUpdateInput = plainData(f, plain);
  if (p.pan) {
    data.panEnc = encryptField(p.pan);
    data.panLast4 = last4(p.pan);
  }
  if (p.activate) data.status = "ACTIVE";
  if (p.dojChanged) data.dateOfJoining = dayDate(f.dateOfJoining!);
  if (p.bioChanged) data.biometricCode = f.biometricCode;
  const nextJob = {
    legalEntityId: f.legalEntityId,
    branchId: f.branchId,
    departmentId: f.departmentId,
    designationId: f.designationId,
    gradeId: f.gradeId,
    employmentTypeId: f.employmentTypeId,
    costCentreId: f.costCentreId,
    workMode: f.workMode,
    reportingManagerId: managerId,
  };
  if (p.jobChanged) Object.assign(data, nextJob);
  const today = c.todayD;
  const doj = f.dateOfJoining ? dayDate(f.dateOfJoining) : today;

  await prisma.$transaction(
    async (tx) => {
      if (Object.keys(data).length) await tx.employee.update({ where: { id: e.id }, data });
      if (p.dojChanged) await tx.employeeJob.updateMany({ where: { tenantId: c.t, employeeId: e.id, changeType: "JOIN" }, data: { effectiveFrom: doj } });
      if (p.jobChanged) {
        const eff = doj > today ? doj : today;
        const last = await tx.employeeJob.findFirst({ where: { tenantId: c.t, employeeId: e.id }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] });
        const jobData = { ...nextJob, functionalManagerId: e.dottedLineManagerId };
        if (last && last.effectiveFrom >= eff) {
          // Same-day (or not yet started) record: correct it in place instead of stacking another row.
          await tx.employeeJob.update({ where: { id: last.id }, data: jobData });
        } else {
          if (last) await tx.employeeJob.update({ where: { id: last.id }, data: { effectiveTo: dayBefore(eff) } });
          await tx.employeeJob.create({
            data: { tenantId: c.t, employeeId: e.id, effectiveFrom: eff, changeType: p.jobChangeType ?? "TRANSFER", ...jobData, reason: "Imported from Excel", createdById: ctx.user.id },
          });
        }
        if (managerId !== e.reportingManagerId)
          await tx.reportingLineChange.create({
            data: { tenantId: c.t, employeeId: e.id, lineType: "REPORTING", oldManagerId: e.reportingManagerId, newManagerId: managerId, effectiveFrom: eff, status: "APPLIED", reason: "Imported from Excel", createdById: ctx.user.id },
          });
      }
      if (p.bioChanged) {
        const eff = f.dateOfJoining && f.dateOfJoining > c.today ? f.dateOfJoining : c.today;
        await changeMachineId(tx, { tenantId: c.t, employeeId: e.id, newCode: f.biometricCode, effective: eff });
      }
      if (p.bank) {
        if (p.bank.kind === "new" && p.bank.account) {
          await tx.employeeBankAccount.updateMany({ where: { employeeId: e.id, isCurrent: true }, data: { isCurrent: false } });
          await tx.employeeBankAccount.create({
            data: {
              employeeId: e.id,
              holderName: p.bank.holderName,
              accountNumberEnc: encryptField(p.bank.account),
              accountLast4: last4(p.bank.account),
              ifsc: p.bank.ifsc,
              bankName: p.bank.bankName,
              branchName: p.bank.branchName,
              accountType: p.bank.accountType,
              paymentMode: p.bank.paymentMode,
              effectiveFrom: doj > today ? doj : today,
              isCurrent: true,
            },
          });
        } else if (p.bank.kind === "update" && e.bankAccounts[0]) {
          await tx.employeeBankAccount.update({
            where: { id: e.bankAccounts[0].id },
            data: { holderName: p.bank.holderName, bankName: p.bank.bankName, branchName: p.bank.branchName, accountType: p.bank.accountType, paymentMode: p.bank.paymentMode },
          });
        }
      }
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  const before: Record<string, unknown> = { ...auditSafe({ ...e, dateOfBirth: fmt(e.dateOfBirth), currentAddress: e.currentAddress as Addr | null, permanentAddress: e.permanentAddress as Addr | null } as unknown as Final, plain) };
  const after: Record<string, unknown> = { ...auditSafe(f, plain) };
  if (p.jobChanged) {
    for (const k of JOB_FIELDS) if ((e[k] ?? null) !== (f[k] ?? null)) {
      before[k] = e[k] ?? null;
      after[k] = f[k] ?? null;
    }
    if (managerId !== e.reportingManagerId) {
      before.reportingManagerId = e.reportingManagerId;
      after.reportingManagerId = managerId;
    }
  }
  if (p.dojChanged) {
    before.dateOfJoining = fmt(e.dateOfJoining);
    after.dateOfJoining = f.dateOfJoining;
  }
  if (p.bioChanged) {
    before.biometricCode = e.biometricCode;
    after.biometricCode = f.biometricCode;
  }
  if (p.pan) {
    before.panLast4 = e.panLast4;
    after.panLast4 = last4(p.pan);
  }
  if (p.activate) {
    before.status = e.status;
    after.status = "ACTIVE";
  }
  if (p.bank) {
    before.bankAccountLast4 = e.bankAccounts[0]?.accountLast4 ?? null;
    after.bankAccountLast4 = p.bank.account ? last4(p.bank.account) : (e.bankAccounts[0]?.accountLast4 ?? null);
    after.bankChange = p.bank.kind;
  }
  if (Object.keys(after).length) await audit(ctx, "employee.import.update", "Employee", e.id, { before, after });
}

/** Saves the given rows (a chunk of `order` from checkImport), re-checking the whole file first. */
export async function saveImport(ctx: AppContext, buf: Buffer, fileName: string, rows: number[]): Promise<ImportSaveResult> {
  const { c, plans } = await analyse(ctx, buf, fileName);
  const want = new Set(rows.slice(0, IMPORT_CHUNK * 2));
  const order = saveOrder(plans).filter((r) => want.has(r));
  const byRow = new Map(plans.map((p) => [p.row, p]));
  const idByCode = new Map<string, string>();
  const result: ImportSaveResult = { created: 0, updated: 0, skipped: 0, failed: [], notes: [] };
  const shiftGroups = new Map<string, { shiftId: string; weeklyOffPatternId: string; validFrom: string; label: string; ids: string[] }>();
  for (const rowNo of order) {
    const p = byRow.get(rowNo);
    if (!p || (p.action !== "create" && p.action !== "update")) {
      result.skipped++;
      continue;
    }
    try {
      const id = p.action === "create" ? await saveCreate(ctx, c, p, idByCode) : (await saveUpdate(ctx, c, p, idByCode), p.existing!.id);
      if (p.action === "create") result.created++;
      else result.updated++;
      if (p.shift) {
        const key = `${p.shift.shiftId}|${p.shift.weeklyOffPatternId}|${p.shift.validFrom}`;
        const g = shiftGroups.get(key) ?? { ...p.shift, ids: [] };
        g.ids.push(id);
        shiftGroups.set(key, g);
      }
    } catch (e) {
      result.failed.push({ row: p.row, code: p.code, error: friendlyError(e) });
    }
  }
  // rows not in the order (unchanged or with problems since the check)
  result.skipped += [...want].filter((r) => !order.includes(r)).length;

  for (const g of shiftGroups.values()) {
    const r = await assignShiftPlan(ctx, {
      everyone: false,
      branchIds: [],
      departmentIds: [],
      designationIds: [],
      employeeIds: g.ids,
      mode: "shift",
      shiftId: g.shiftId,
      weeklyOffPatternId: g.weeklyOffPatternId,
      validFrom: g.validFrom,
    });
    if (!r.ok) result.notes.push(`Shift ${g.label} for ${g.ids.length} ${g.ids.length === 1 ? "person" : "people"} wasn't set: ${r.error}`);
  }
  if (result.created || result.updated)
    await audit(ctx, "employee.import", "Employee", ctx.tenant.id, { after: { fileName, created: result.created, updated: result.updated, failed: result.failed.length } });
  return result;
}

// ─── Problem report ───────────────────────────────────────────────────────

/** The uploaded rows with two columns in front: what happens to each row and its problems. */
export async function problemReport(ctx: AppContext, buf: Buffer, fileName: string): Promise<Buffer> {
  const { c, table, plans } = await analyse(ctx, buf, fileName);
  const byRow = new Map(plans.map((p) => [p.row, p]));
  const known = new Map(SHEET_COLUMNS.map((col) => [col.key, col]));
  const cols: WColumn[] = [
    { header: RESULT_HEADER, width: 14 },
    { header: PROBLEMS_HEADER, width: 60 },
    ...table.headers.map((h, i) => {
      const k = table.keys[i];
      const col = k ? known.get(k) : undefined;
      return { header: col?.header ?? h, width: col?.width ?? 16, kind: col?.kind, list: col?.list, listAllowOther: true, required: col?.required === "always" };
    }),
  ];
  const actionLabel: Record<RowAction, string> = { create: "New", update: "Update", unchanged: "No change", error: "Fix this row" };
  const rows: WCell[][] = table.rows.map((r) => {
    const p = byRow.get(r.rowNumber)!;
    const notes = [...p.errors, ...p.warnings.map((w) => `Note: ${w}`)].join("\n");
    return [
      { v: actionLabel[p.action], style: p.action === "error" ? "problem" : "ok" },
      notes ? { v: notes, style: p.action === "error" ? "problem" : "wrap" } : null,
      ...table.headers.map((_, i) => {
        const k = table.keys[i];
        const raw = r.cells[i] ?? null;
        if (raw === null) return null;
        if (k && known.get(k)?.kind === "date") {
          const d = parseDate(raw);
          return d ? dayDate(d) : cellText(raw);
        }
        return typeof raw === "boolean" ? (raw ? "Yes" : "No") : raw;
      }),
    ];
  });
  // Rows with problems first, so they're easy to find; the row order is otherwise kept.
  const order = rows.map((row, i) => ({ row, bad: byRow.get(table.rows[i].rowNumber)!.action === "error", i }));
  order.sort((a, b) => Number(b.bad) - Number(a.bad) || a.i - b.i);
  return writeWorkbook({
    title: "Employee import problems",
    sheets: [{ name: "Employees", columns: cols, rows: order.map((o) => o.row), blankRows: 0, freezeColumns: 2 }],
    lists: sheetLists(c),
  });
}
