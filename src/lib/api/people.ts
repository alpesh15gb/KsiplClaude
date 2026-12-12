// Read queries and serialisers for people (directory, profile, team).
// Groups follow profileAccess(); sensitive fields follow fieldAccess() from
// rbac.ts, the same rules as the web. Decryption happens only for "full".
import "server-only";
import type { Prisma, EmployeeStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptField } from "@/lib/crypto";
import { audit, type AppContext } from "@/lib/auth/session";
import { can, canReveal, fieldAccess, profileAccess, type SensitiveField } from "@/lib/rbac";
import type {
  Address,
  EmployeeDetail,
  EmployeeSummary,
  PersonRef,
  SensitiveValue,
  TeamMember,
  TeamResponse,
} from "@/shared/schemas";

/** Statuses that count as "in the company" for directory, team and org chart. */
export const ACTIVE_STATUSES: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE", "INVITED"];

export const summarySelect = {
  id: true,
  code: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  workEmail: true,
  status: true,
  designation: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true, code: true } },
} satisfies Prisma.EmployeeSelect;

type SummaryRow = Prisma.EmployeeGetPayload<{ select: typeof summarySelect }>;

export const personSelect = {
  id: true,
  code: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  designation: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

type PersonRow = Prisma.EmployeeGetPayload<{ select: typeof personSelect }>;

export const displayName = (e: { fullName: string; preferredName: string | null }) => e.preferredName?.trim() || e.fullName;
export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export function toSummary(e: SummaryRow): EmployeeSummary {
  return {
    id: e.id,
    code: e.code,
    fullName: e.fullName,
    preferredName: e.preferredName,
    displayName: displayName(e),
    photoUrl: e.photoUrl,
    designation: e.designation,
    department: e.department,
    branch: e.branch,
    workEmail: e.workEmail,
    status: e.status,
  };
}

export function toPerson(e: PersonRow): PersonRef {
  return {
    id: e.id,
    code: e.code,
    fullName: e.fullName,
    displayName: displayName(e),
    photoUrl: e.photoUrl,
    designation: e.designation?.name ?? null,
  };
}

export async function employeeSummary(tenantId: string, id: string | null | undefined): Promise<EmployeeSummary | null> {
  if (!id) return null;
  const row = await prisma.employee.findFirst({ where: { id, tenantId }, select: summarySelect });
  return row ? toSummary(row) : null;
}

// ─── Masking ───────────────────────────────────────────────────────────────

const xTail = (last: string, totalLen: number) => "X".repeat(Math.max(totalLen - last.length, 4)) + last;
export const maskPan = (last4: string) => `XXXXXX${last4}`; // ABCPD1234E -> XXXXXX234E
export const maskAadhaar = (last4: string) => `XXXX XXXX ${last4}`;

function sensitive(
  ctx: AppContext,
  field: SensitiveField,
  vis: "full" | "masked" | "last4",
  full: () => string | null,
  masked: () => string | null,
): SensitiveValue | null {
  const reveal = canReveal(ctx.actor, field);
  if (vis === "full") {
    let v: string | null = null;
    try {
      v = full();
    } catch (e) {
      console.error(`[api] could not decrypt ${field}`, e instanceof Error ? e.message : e);
    }
    if (v) return { visibility: "full", value: v, canReveal: false };
    const m = masked();
    return m ? { visibility: "masked", value: m, canReveal: false } : null;
  }
  const m = masked();
  return m ? { visibility: vis, value: m, canReveal: reveal } : null;
}

function asAddress(v: Prisma.JsonValue | null): Partial<Address> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : undefined);
  return {
    line1: s("line1"),
    line2: s("line2") ?? null,
    city: s("city"),
    district: s("district") ?? null,
    stateCode: s("stateCode") as Address["stateCode"] | undefined,
    pincode: s("pincode"),
  };
}

// ─── Profile detail ────────────────────────────────────────────────────────

const detailInclude = {
  designation: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true, code: true } },
  legalEntity: { select: { id: true, name: true } },
  grade: { select: { id: true, name: true } },
  employmentType: { select: { id: true, name: true, code: true } },
  costCentre: { select: { id: true, name: true, code: true } },
  reportingManager: { select: personSelect },
  dottedLineManager: { select: personSelect },
  bankAccounts: { where: { isCurrent: true }, orderBy: { effectiveFrom: "desc" }, take: 1 },
  emergencyContacts: { orderBy: { name: "asc" } },
  _count: { select: { directReports: { where: { status: { in: ACTIVE_STATUSES } } } } },
} satisfies Prisma.EmployeeInclude;

/**
 * The profile of `id` as the signed-in person may see it, or null when it
 * doesn't exist in this tenant (or is a draft / exited record they may not see).
 */
export async function loadEmployeeDetail(ctx: AppContext, id: string): Promise<EmployeeDetail | null> {
  const e = await prisma.employee.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: detailInclude });
  if (!e) return null;
  const isSelf = ctx.actor.employeeId === e.id;
  if (!ACTIVE_STATUSES.includes(e.status) && !isSelf && !can(ctx.roles, "employee.view.all")) return null;

  const access = profileAccess(ctx.actor, e.id);
  const fa = (f: SensitiveField) => (access === "directory" ? "none" : fieldAccess(ctx.actor, e.id, f));

  const contactVis = fa("personalContact");
  const personalVis = fa("personal");
  const panVis = access === "full" ? fa("pan") : "none";
  const aadhaarVis = access === "full" ? fa("aadhaar") : "none";
  const uanVis = access === "full" ? fa("uanEsic") : "none";
  const bankVis = fa("bank");
  const bank = e.bankAccounts[0];

  const revealedFull: string[] = [];
  const statutory =
    panVis === "none" && aadhaarVis === "none" && uanVis === "none"
      ? null
      : {
          pan:
            panVis === "none"
              ? null
              : sensitive(ctx, "pan", panVis, () => {
                  const v = decryptField(e.panEnc);
                  if (v) revealedFull.push("pan");
                  return v;
                }, () => (e.panLast4 ? maskPan(e.panLast4) : null)),
          // Only the last 4 digits of Aadhaar are ever stored.
          aadhaar: aadhaarVis === "none" || !e.aadhaarLast4 ? null : { visibility: "last4" as const, value: maskAadhaar(e.aadhaarLast4), canReveal: false },
          uan: uanVis === "none" ? null : sensitive(ctx, "uanEsic", uanVis, () => e.uan, () => (e.uan ? xTail(e.uan.slice(-4), e.uan.length) : null)),
          prevPfMemberId:
            uanVis === "none"
              ? null
              : sensitive(ctx, "uanEsic", uanVis, () => e.prevPfMemberId, () => (e.prevPfMemberId ? xTail(e.prevPfMemberId.slice(-4), e.prevPfMemberId.length) : null)),
          esicIp: uanVis === "none" ? null : sensitive(ctx, "uanEsic", uanVis, () => e.esicIp, () => (e.esicIp ? xTail(e.esicIp.slice(-4), e.esicIp.length) : null)),
          pfApplicable: e.pfApplicable,
          esiApplicable: e.esiApplicable,
          ptApplicable: e.ptApplicable,
          vpfPercent: e.vpfPercent,
        };

  const bankOut =
    bankVis === "none" || !bank
      ? null
      : (() => {
          const accountNumber = sensitive(ctx, "bank", bankVis, () => {
            const v = decryptField(bank.accountNumberEnc);
            if (v) revealedFull.push("bank");
            return v;
          }, () => xTail(bank.accountLast4, 12));
          return accountNumber
            ? {
                holderName: bank.holderName,
                accountNumber,
                ifsc: bank.ifsc,
                bankName: bank.bankName,
                branchName: bank.branchName,
                accountType: bank.accountType,
                paymentMode: bank.paymentMode,
                effectiveFrom: isoDate(bank.effectiveFrom)!,
              }
            : null;
        })();

  // Spec §4.4: viewing a full PAN / bank number of someone else is logged.
  if (revealedFull.length && !isSelf) {
    await audit(ctx, "employee.sensitive.view", "Employee", e.id, { after: { fields: revealedFull, via: "api" } });
  }

  return {
    ...toSummary(e),
    access,
    isSelf,
    reportingManager: e.reportingManager ? toPerson(e.reportingManager) : null,
    dottedLineManager: e.dottedLineManager ? toPerson(e.dottedLineManager) : null,
    directReportsCount: e._count.directReports,
    work:
      access === "directory"
        ? null
        : {
            legalEntity: e.legalEntity,
            grade: e.grade,
            employmentType: e.employmentType,
            costCentre: e.costCentre,
            contractorName: e.contractorName,
            workMode: e.workMode,
            biometricCode: e.biometricCode,
            dateOfJoining: isoDate(e.dateOfJoining),
            confirmationDueDate: isoDate(e.confirmationDueDate),
            confirmationDate: isoDate(e.confirmationDate),
            probationStatus: e.probationStatus,
            noticeDays: e.noticeDays,
            dateOfExit: isoDate(e.dateOfExit),
          },
    personalContact:
      contactVis === "full"
        ? { mobile: e.mobile, altMobile: e.altMobile, personalEmail: e.personalEmail, whatsappOptIn: e.whatsappOptIn }
        : null,
    personal:
      personalVis === "full"
        ? {
            dateOfBirth: isoDate(e.dateOfBirth),
            gender: e.gender,
            maritalStatus: e.maritalStatus,
            bloodGroup: e.bloodGroup,
            nationality: e.nationality,
            fatherOrSpouseName: e.fatherOrSpouseName,
            disabilityCategory: e.disabilityCategory,
            currentAddress: asAddress(e.currentAddress),
            permanentAddress: asAddress(e.permanentAddress),
          }
        : null,
    statutory,
    bank: bankOut,
    emergencyContacts:
      contactVis === "full" ? e.emergencyContacts.map((c) => ({ id: c.id, name: c.name, relationship: c.relationship, mobile: c.mobile })) : null,
  };
}

// ─── Directory ─────────────────────────────────────────────────────────────

export async function listDirectory(
  ctx: AppContext,
  q: { q?: string; departmentId?: string; branchId?: string; statuses: EmployeeStatus[]; cursor?: string; limit: number },
) {
  const where: Prisma.EmployeeWhereInput = {
    tenantId: ctx.tenant.id,
    status: { in: q.statuses },
    ...(q.departmentId ? { departmentId: q.departmentId } : {}),
    ...(q.branchId ? { branchId: q.branchId } : {}),
  };
  const term = q.q?.trim();
  if (term) {
    const ci = { contains: term, mode: "insensitive" as const };
    const or: Prisma.EmployeeWhereInput[] = [
      { fullName: ci },
      { preferredName: ci },
      { code: ci },
      { workEmail: ci },
      { designation: { name: ci } },
      { department: { name: ci } },
      { branch: { name: ci } },
    ];
    // Spec §4.6.7: search by mobile is for HR only.
    const digits = term.replace(/[^0-9]/g, "");
    if (digits.length >= 4 && can(ctx.roles, "employee.manage")) or.push({ mobile: { contains: digits } });
    where.OR = or;
  }

  const [rows, total] = await Promise.all([
    prisma.employee.findMany({
      where,
      select: summarySelect,
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    }),
    prisma.employee.count({ where }),
  ]);
  const page = rows.slice(0, q.limit);
  return {
    items: page.map(toSummary),
    meta: { nextCursor: rows.length > q.limit ? page[page.length - 1].id : null, limit: q.limit, total },
  };
}

// ─── Team ──────────────────────────────────────────────────────────────────

const teamSelect = {
  ...summarySelect,
  mobile: true,
  workMode: true,
  reportingManagerId: true,
  _count: { select: { directReports: { where: { status: { in: ACTIVE_STATUSES } } } } },
} satisfies Prisma.EmployeeSelect;

type TeamRow = Prisma.EmployeeGetPayload<{ select: typeof teamSelect }>;

export const TEAM_PAGE_SIZE = 50;

/** Calendar "today" in IST as a UTC-midnight date (matches @db.Date columns). */
function istToday(): Date {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

/** MD and HR Admin get a company view (department picker) instead of the scope switch. */
export function teamCompanyView(ctx: AppContext) {
  return ctx.roles.includes("MD") || ctx.roles.includes("HR_ADMIN");
}

/** True when the person has managers below them and the company lets supervisors see everyone below. */
export function teamCanSwitchScope(ctx: AppContext) {
  const direct = ctx.actor.directIds?.size ?? 0;
  return !teamCompanyView(ctx) && ctx.tenant.managerScopeAllLevels && ctx.actor.teamIds.size > direct;
}

type ShiftToday = TeamMember["shiftToday"];

const asWeeklyRule = (j: unknown): { days: number[]; saturdays: number[] } | null => {
  if (!j || typeof j !== "object") return null;
  const o = j as { days?: unknown; saturdays?: unknown };
  const nums = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  return { days: nums(o.days), saturdays: nums(o.saturdays) };
};

/** Today's shift per employee from the roster: a day assignment wins, else the standing plan. */
export async function shiftsToday(tenantId: string, employeeIds: string[], day: Date = istToday()): Promise<Map<string, ShiftToday>> {
  const out = new Map<string, ShiftToday>();
  if (employeeIds.length === 0) return out;
  const [assignments, plans] = await Promise.all([
    prisma.shiftAssignment.findMany({ where: { tenantId, employeeId: { in: employeeIds }, date: day } }),
    prisma.employeeShiftPlan.findMany({
      where: { tenantId, employeeId: { in: employeeIds }, validFrom: { lte: day }, OR: [{ validTo: null }, { validTo: { gte: day } }] },
      orderBy: [{ validFrom: "desc" }, { createdAt: "desc" }],
      include: { shift: true, rotation: true, weeklyOffPattern: true },
    }),
  ]);
  const planOf = new Map<string, (typeof plans)[number]>();
  for (const p of plans) if (!planOf.has(p.employeeId)) planOf.set(p.employeeId, p);

  // Shift ids we still need to look up (day assignments and rotation steps).
  const need = new Set<string>();
  const rotationStep = new Map<string, { shiftId?: string | null; weeklyOff?: boolean } | null>();
  for (const a of assignments) if (a.shiftId) need.add(a.shiftId);
  for (const [empId, p] of planOf) {
    if (!p.rotation || !p.rotationStartDate || p.rotation.cycleDays <= 0) continue;
    const diff = Math.round((day.getTime() - p.rotationStartDate.getTime()) / 86_400_000);
    const idx = ((diff % p.rotation.cycleDays) + p.rotation.cycleDays) % p.rotation.cycleDays;
    const steps = Array.isArray(p.rotation.steps) ? (p.rotation.steps as { day?: number; shiftId?: string | null; weeklyOff?: boolean }[]) : [];
    const step = steps.find((s) => s && s.day === idx) ?? null;
    rotationStep.set(empId, step);
    if (step?.shiftId) need.add(step.shiftId);
  }
  const shifts = need.size
    ? await prisma.shift.findMany({ where: { tenantId, id: { in: [...need] } }, select: { id: true, name: true, code: true, startTime: true, endTime: true } })
    : [];
  const shiftBy = new Map(shifts.map((s) => [s.id, s]));
  const view = (s: { name: string; code: string; startTime: string; endTime: string } | null | undefined, weeklyOff: boolean): ShiftToday => ({
    name: s?.name ?? null,
    code: s?.code ?? null,
    startTime: s?.startTime ?? null,
    endTime: s?.endTime ?? null,
    weeklyOff,
  });

  const assignmentOf = new Map(assignments.map((a) => [a.employeeId, a]));
  const weekday = day.getUTCDay();
  const nthSaturday = Math.ceil(day.getUTCDate() / 7);
  for (const id of employeeIds) {
    const a = assignmentOf.get(id);
    if (a) {
      out.set(id, view(a.shiftId ? shiftBy.get(a.shiftId) : null, a.isWeeklyOff));
      continue;
    }
    const p = planOf.get(id);
    if (!p) continue;
    if (rotationStep.has(id)) {
      const st = rotationStep.get(id);
      out.set(id, view(st?.shiftId ? shiftBy.get(st.shiftId) : null, !!st?.weeklyOff));
      continue;
    }
    const rule = asWeeklyRule(p.weeklyOffPattern?.rule);
    const off = !!rule && (rule.days.includes(weekday) || (weekday === 6 && rule.saturdays.includes(nthSaturday)));
    out.set(id, view(p.shift, off));
  }
  return out;
}

/**
 * Today's attendance status per employee, from AttendanceDay. firstIn is the
 * real instant (the table keeps IST wall-clock times).
 */
async function attendanceToday(tenantId: string, employeeIds: string[], day: Date): Promise<{ connected: boolean; byId: Map<string, { code: string; firstIn: string | null }> }> {
  const byId = new Map<string, { code: string; firstIn: string | null }>();
  if (employeeIds.length === 0) return { connected: true, byId };
  try {
    const rows = await prisma.attendanceDay.findMany({
      where: { tenantId, attendanceDate: day, employeeId: { in: employeeIds } },
      select: { employeeId: true, statusCode: true, firstInLocal: true, isInProgress: true },
    });
    for (const r of rows) {
      // A day still running with no punch yet reads "Absent" in the table; show it as "no punch yet".
      if (r.isInProgress && !r.firstInLocal && (r.statusCode === "A" || r.statusCode === "MP")) continue;
      byId.set(r.employeeId, { code: r.statusCode, firstIn: r.firstInLocal ? new Date(r.firstInLocal.getTime() - 330 * 60_000).toISOString() : null });
    }
    return { connected: true, byId };
  } catch (e) {
    console.error("[team] today's attendance failed", e);
    return { connected: false, byId };
  }
}

/** Work allotted for today per person: done today, and still open that was due by the end of today. */
async function workToday(tenantId: string, employeeIds: string[], day: Date): Promise<Map<string, { done: number; pending: number }>> {
  const out = new Map<string, { done: number; pending: number }>();
  if (employeeIds.length === 0) return out;
  // `day` is the IST date at UTC midnight; IST midnight is 5.5 hours earlier.
  const start = new Date(day.getTime() - 330 * 60_000);
  const end = new Date(start.getTime() + 86_400_000);
  try {
    const rows = await prisma.task.findMany({
      where: {
        tenantId,
        assigneeEmployeeId: { in: employeeIds },
        isPrivate: false,
        AND: [{ OR: [{ proposalStatus: null }, { proposalStatus: "APPROVED" }] }],
        OR: [
          { status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] }, dueAt: { lt: end } },
          { status: { in: ["DONE", "VERIFIED"] }, doneAt: { gte: start, lt: end } },
        ],
      },
      select: { assigneeEmployeeId: true, status: true },
    });
    for (const r of rows) {
      const w = out.get(r.assigneeEmployeeId) ?? { done: 0, pending: 0 };
      if (r.status === "DONE" || r.status === "VERIFIED") w.done++;
      else w.pending++;
      out.set(r.assigneeEmployeeId, w);
    }
  } catch (e) {
    console.error("[team] today's work failed", e);
  }
  return out;
}

export type LoadTeamInput = { scope?: "direct" | "all"; departmentId?: string | null; page?: number };

/**
 * My team, one page (50) at a time. Opens on direct reports; "all" is
 * everyone below me when the company allows it (MD/HR: everyone, optionally
 * one department). Directory fields + work mode; personal mobile only where
 * fieldAccess allows it.
 */
export async function loadTeam(ctx: AppContext, input: LoadTeamInput = {}): Promise<TeamResponse> {
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId;
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const directIds = [...(ctx.actor.directIds ?? [])];
  const companyView = teamCompanyView(ctx);
  const canSwitchScope = teamCanSwitchScope(ctx);
  const today = istToday();

  let scope: TeamResponse["scope"] = "direct";
  if (companyView && (input.scope === "all" || directIds.length === 0)) scope = "company";
  else if (input.scope === "all" && canSwitchScope) scope = "all_levels";

  const skip = (page - 1) * TEAM_PAGE_SIZE;
  let where: Prisma.EmployeeWhereInput;
  let pageRows: TeamRow[];
  let total: number;
  const depth = new Map<string, number>();
  const nameOf = new Map<string, string>();

  if (scope === "company") {
    where = {
      tenantId: T,
      status: { in: ACTIVE_STATUSES },
      ...(me ? { id: { not: me } } : {}),
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    };
    [pageRows, total] = await Promise.all([
      prisma.employee.findMany({ where, select: teamSelect, orderBy: [{ fullName: "asc" }, { id: "asc" }], skip, take: TEAM_PAGE_SIZE }),
      prisma.employee.count({ where }),
    ]);
  } else if (scope === "all_levels" && me) {
    const ids = [...ctx.actor.teamIds];
    where = { tenantId: T, id: { in: ids } };
    // Depth needs the whole team's reporting lines (two small columns), then one page of details.
    const lines = await prisma.employee.findMany({ where, select: { id: true, reportingManagerId: true, fullName: true } });
    const managerOf = new Map(lines.map((r) => [r.id, r.reportingManagerId]));
    for (const r of lines) nameOf.set(r.id, r.fullName);
    for (const r of lines) {
      let d = 1;
      let cur = r.reportingManagerId;
      const seen = new Set([r.id]);
      while (cur && cur !== me && !seen.has(cur)) {
        seen.add(cur);
        d++;
        cur = managerOf.get(cur) ?? null;
      }
      depth.set(r.id, cur === me ? d : 0);
    }
    const ordered = [...lines].sort((a, b) => (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0) || a.fullName.localeCompare(b.fullName));
    total = ordered.length;
    const slice = ordered.slice(skip, skip + TEAM_PAGE_SIZE).map((r) => r.id);
    const rows = await prisma.employee.findMany({ where: { tenantId: T, id: { in: slice } }, select: teamSelect });
    const byId = new Map(rows.map((r) => [r.id, r]));
    pageRows = slice.map((id) => byId.get(id)).filter((r): r is TeamRow => !!r);
  } else {
    where = { tenantId: T, id: { in: directIds } };
    for (const id of directIds) depth.set(id, 1);
    [pageRows, total] = await Promise.all([
      directIds.length
        ? prisma.employee.findMany({ where, select: teamSelect, orderBy: [{ fullName: "asc" }, { id: "asc" }], skip, take: TEAM_PAGE_SIZE })
        : Promise.resolve([] as TeamRow[]),
      Promise.resolve(directIds.length),
    ]);
  }

  const dottedIds = scope === "direct" && page === 1 ? [...(ctx.actor.dottedIds ?? [])] : [];
  const dottedRows = dottedIds.length
    ? await prisma.employee.findMany({ where: { tenantId: T, id: { in: dottedIds } }, select: teamSelect, orderBy: [{ fullName: "asc" }] })
    : [];

  const in30 = new Date(today.getTime() + 30 * 86_400_000);
  const emptyScope = scope === "direct" && directIds.length === 0;
  const [onNotice, probationDue, shifts, attendance, work] = await Promise.all([
    emptyScope ? 0 : prisma.employee.count({ where: { AND: [where, { status: "ON_NOTICE" }] } }),
    emptyScope
      ? 0
      : prisma.employee.count({
          where: { AND: [where, { probationStatus: { in: ["ON_PROBATION", "EXTENDED"] }, confirmationDueDate: { lte: in30 } }] },
        }),
    shiftsToday(T, [...pageRows, ...dottedRows].map((r) => r.id), today),
    attendanceToday(T, [...pageRows, ...dottedRows].map((r) => r.id), today),
    workToday(T, [...pageRows, ...dottedRows].map((r) => r.id), today),
  ]);

  const toMember = (r: TeamRow, d: number): TeamMember => ({
    ...toSummary(r),
    reportingManagerId: r.reportingManagerId,
    reportingManagerName: d > 1 && r.reportingManagerId ? (nameOf.get(r.reportingManagerId) ?? null) : null,
    depth: d,
    directReportsCount: r._count.directReports,
    workMode: r.workMode,
    mobile: fieldAccess(ctx.actor, r.id, "personalContact") === "full" ? r.mobile : null,
    shiftToday: shifts.get(r.id) ?? null,
    attendanceToday: attendance.byId.get(r.id) ?? null,
    work: work.get(r.id) ?? { done: 0, pending: 0 },
  });

  return {
    scope,
    members: pageRows.map((r) => toMember(r, scope === "company" ? 0 : (depth.get(r.id) ?? 1))),
    dottedLine: dottedRows.map((r) => toMember(r, 1)),
    summary: { headcount: total, onNotice, probationDue },
    page,
    pageSize: TEAM_PAGE_SIZE,
    total,
    hasMore: skip + pageRows.length < total,
    canSwitchScope,
    companyView,
    departmentId: scope === "company" ? (input.departmentId ?? null) : null,
    attendanceConnected: attendance.connected,
  };
}
