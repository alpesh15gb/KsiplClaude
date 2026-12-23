// Attendance reports for HR, payroll and site supervisors: one place that works out who and which dates a
// report covers, reads the computed days, and lays them out as tables. The same tables come out as a
// coloured Excel file (src/lib/export/xlsx-report.ts), a CSV, or a print page that saves as PDF
// (src/app/(print)/attendance/print). The monthly photo sheet (one A4 page per person) is built here too.
//
// Scope is the same as the attendance screens: HR and payroll (attendance.all) see everyone; supervisors
// (attendance.team) see their own team, and not the payroll summary or the raw punch log.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ok, fail, NO_ACCESS, ACTIVE_STATUSES, type Result } from "@/lib/services/org-common";
import type { RCell, RColumn, RSheet } from "@/lib/export/xlsx-report";
import {
  OFF_LIKE, OUTSIDE, PRESENT_LIKE, STATUS_LABEL, dayCode, hm, hmZero, monthLabel, monthWeeks, pct, resolvePeriod, round2,
  shortDate, sourceLabel, t12, t12s, toneFor, weekdayShort, type ResolvedPeriod, type Tone,
} from "@/shared/attendance-report";
import { istToday } from "./compute";
import { attendanceSummaryFor } from "./periods";

export const REPORT_KINDS = ["daily", "muster", "weekly", "late", "absent", "missed", "overtime", "sites", "summary", "punches"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
/** Reports supervisors may run for their own team. */
export const TEAM_KINDS: ReportKind[] = ["daily", "muster", "weekly", "late", "absent", "missed", "overtime", "sites"];

const FIXED: Partial<Record<ReportKind, "week" | "month">> = { muster: "month", summary: "month", weekly: "week" };
export const fixedPeriodOf = (kind: ReportKind) => FIXED[kind];

const TITLES: Record<ReportKind, string> = {
  daily: "Daily attendance",
  muster: "Monthly muster",
  weekly: "Weekly attendance",
  late: "Late coming and early going",
  absent: "Absent days",
  missed: "Missed punches",
  overtime: "Overtime",
  sites: "Site attendance summary",
  summary: "Payroll attendance summary",
  punches: "Raw punches",
};

export type ReportInput = {
  kind: ReportKind;
  period?: string | null;
  date?: string | null;
  month?: string | null;
  from?: string | null;
  to?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  /** Employee id or employee code (one person). */
  employee?: string | null;
};

export type ReportTile = { label: string; value: string | number; tone?: Tone };
export type ReportDoc = {
  kind: ReportKind;
  title: string;
  company: string;
  /** Period, scope and when it was made. */
  lines: string[];
  period: ResolvedPeriod;
  scopeLabel: string;
  filename: string;
  tiles: ReportTile[];
  sheets: RSheet[];
  orientation: "landscape" | "portrait";
  /** Show the colour key under the tables. */
  legend: boolean;
  /** Signature boxes at the foot of the printed register. */
  signatures?: string[];
  generatedAt: Date;
};

const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ID = /^[A-Za-z0-9_-]{1,40}$/;

export const LEGEND: { code: string; label: string; tone: Tone }[] = [
  { code: "P", label: "Present", tone: "present" },
  { code: "A", label: "Absent", tone: "absent" },
  { code: "HD", label: "Half day", tone: "half" },
  { code: "MP", label: "Missed punch", tone: "missed" },
  { code: "CL, SL, L", label: "Leave (by type)", tone: "leave" },
  { code: "OD, WFH", label: "On duty, work from home", tone: "duty" },
  { code: "WO, H", label: "Week off, holiday", tone: "off" },
  { code: "WOP, HP", label: "Worked on week off or holiday", tone: "present" },
];

function nowIst(): string {
  const d = new Date(Date.now() + 330 * 60_000);
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${shortDate(d.toISOString().slice(0, 10))}, ${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

// ─── scope ──────────────────────────────────────────────────────────────────

type Emp = {
  id: string; code: string; fullName: string; biometricCode: string | null; photoUrl: string | null; dateOfJoining: Date | null;
  branchId: string | null; branch: string; branchType: string | null; department: string; designation: string;
};

async function loadScope(ctx: AppContext, input: Omit<ReportInput, "kind">, from: string, to: string): Promise<Result<{ emps: Emp[]; label: string }>> {
  const all = can(ctx.roles, "attendance.all");
  const tenantId = ctx.tenant.id;
  for (const v of [input.branchId, input.departmentId]) if (v && !ID.test(v)) return fail(400, "That branch or department isn't valid.");
  const person = input.employee?.trim();
  if (person && !/^[A-Za-z0-9_./ -]{1,60}$/.test(person)) return fail(400, "That employee code isn't valid.");
  const where: Prisma.EmployeeWhereInput = {
    tenantId,
    OR: [{ status: { in: ACTIVE_STATUSES } }, { dateOfExit: { gte: dbDate(from) } }],
    AND: [
      { OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: dbDate(to) } }] },
      ...(person ? [{ OR: [{ id: person }, { code: { equals: person, mode: "insensitive" as const } }, { biometricCode: person }] }] : []),
    ],
    ...(!all ? { id: { in: [...ctx.actor.teamIds] } } : {}),
    ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.departmentId ? { departmentId: input.departmentId } : {}),
  };
  const rows = await prisma.employee.findMany({
    where,
    select: {
      id: true, code: true, fullName: true, biometricCode: true, photoUrl: true, dateOfJoining: true, branchId: true,
      branch: { select: { name: true, type: true } }, department: { select: { name: true } }, designation: { select: { name: true } },
    },
    orderBy: { code: "asc" },
  });
  if (person && !rows.length) return fail(404, `No one with the code ${person} is in your list for these dates.`);
  const parts: string[] = [];
  if (input.branchId) parts.push((await prisma.branch.findFirst({ where: { id: input.branchId, tenantId }, select: { name: true } }))?.name ?? "One branch");
  if (input.departmentId) parts.push((await prisma.department.findFirst({ where: { id: input.departmentId, tenantId }, select: { name: true } }))?.name ?? "One department");
  if (person && rows.length === 1) parts.push(`${rows[0].fullName} (${rows[0].code})`);
  const label = parts.length ? parts.join(" · ") : all ? "Everyone" : "My team";
  return ok({
    emps: rows.map((e) => ({
      id: e.id, code: e.code, fullName: e.fullName, biometricCode: e.biometricCode, photoUrl: e.photoUrl, dateOfJoining: e.dateOfJoining,
      branchId: e.branchId, branch: e.branch?.name ?? "", branchType: e.branch?.type ?? null, department: e.department?.name ?? "", designation: e.designation?.name ?? "",
    })),
    label,
  });
}

type Day = Prisma.AttendanceDayGetPayload<object>;

async function loadDays(tenantId: string, ids: string[], from: string, to: string) {
  const days: Day[] = ids.length
    ? await prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, orderBy: [{ attendanceDate: "asc" }] })
    : [];
  const shiftIds = [...new Set(days.map((d) => d.shiftId).filter((s): s is string => !!s))];
  const shifts = shiftIds.length
    ? await prisma.shift.findMany({ where: { tenantId, id: { in: shiftIds } }, select: { id: true, code: true, name: true, startTime: true, endTime: true } })
    : [];
  const shiftBy = new Map(shifts.map((s) => [s.id, s]));
  const by = new Map(days.map((d) => [`${d.employeeId}|${ymd(d.attendanceDate)}`, d]));
  return { days, by, shiftName: (d: Day | undefined) => (d?.shiftId ? (shiftBy.get(d.shiftId)?.name ?? "") : "") };
}

const col = (header: string, kind?: RColumn["kind"], width?: number): RColumn => ({ header, kind, width });
const isMissed = (d: Day) => d.isMissedPunch || d.status === "MISSED_PUNCH";
const dayTypeLabel = (t: string) => (t === "WEEKLY_OFF" ? "Week off" : t === "HOLIDAY" ? "Holiday" : "Working day");

// ─── the reports ────────────────────────────────────────────────────────────

export async function buildReport(ctx: AppContext, input: ReportInput): Promise<Result<ReportDoc>> {
  const all = can(ctx.roles, "attendance.all");
  if (!all && !can(ctx.roles, "attendance.team")) return fail(403, NO_ACCESS);
  if (!(REPORT_KINDS as readonly string[]).includes(input.kind)) return fail(400, "Pick a report.");
  if (!all && !TEAM_KINDS.includes(input.kind)) return fail(403, "This report is for HR and payroll.");
  if (input.kind === "summary" && !all && !can(ctx.roles, "payroll.view")) return fail(403, NO_ACCESS);
  const today = istToday();
  const pr = resolvePeriod(input, today, FIXED[input.kind]);
  if (!pr.ok) return fail(400, pr.error);
  const period = pr.value;
  const scope = await loadScope(ctx, input, period.from, period.to);
  if (!scope.ok) return scope;
  const { emps, label: scopeLabel } = scope.data;
  const tenantId = ctx.tenant.id;

  const base = {
    kind: input.kind, title: TITLES[input.kind], company: ctx.tenant.name, period, scopeLabel, generatedAt: new Date(),
    lines: [`${period.label} · ${scopeLabel}`, `Made on ${nowIst()}${period.to >= today ? ". Days after today aren't counted yet." : ""}`],
    filename: `attendance-${input.kind}-${period.slug}`,
    orientation: "landscape" as const, legend: false, tiles: [] as ReportTile[],
  };
  const title = (t: string) => [ctx.tenant.name, `${t}, ${period.label}`, scopeLabel];

  if (input.kind === "summary") {
    const rows = await attendanceSummaryFor(tenantId, period.from.slice(0, 7), emps.map((e) => e.id));
    if (!rows.length) return fail(409, `${monthLabel(period.from.slice(0, 7))} isn't locked yet, so there is no payroll summary. Lock it on Month close first, or use the muster.`);
    const columns = [col("Code"), col("Name"), col("Branch"), col("Department"), col("Days in\nmonth", "int"), col("Payable\ndays", "decimal"), col("LOP\ndays", "decimal"), col("Late\nmarks", "int"), col("Late cut\n(days)", "decimal"), col("Net payable\ndays", "decimal"), col("Net LOP\ndays", "decimal"), col("Days\nworked", "decimal"), col("OT working\ndays (h:mm)", "center"), col("OT off\ndays (h:mm)", "center"), col("Comp off\ndays", "decimal")];
    const sum = (f: (r: (typeof rows)[number]) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
    return ok({
      ...base, lines: [...base.lines, "Numbers saved when the month was locked."],
      tiles: [{ label: "People", value: rows.length }, { label: "Payable days", value: sum((r) => r.netPayableDays) }, { label: "LOP days", value: sum((r) => r.netLopDays), tone: "absent" }, { label: "Late marks", value: sum((r) => r.lateCount), tone: "half" }],
      sheets: [{
        name: "Payroll summary", title: title("Payroll attendance summary"), columns, freezeColumns: 2,
        rows: rows.map((r) => [r.employee.code, r.employee.fullName, r.employee.branch, r.employee.department, r.daysInPeriod, r.payableDays, r.lopDays, r.lateCount, r.lateDeductionDays, r.netPayableDays, r.netLopDays, r.daysWorked, hm(r.otWorkingMinutes), hm(r.otOffDayMinutes), r.compOffDays]),
        totals: ["Total", `${rows.length} people`, "", "", "", sum((r) => r.payableDays), sum((r) => r.lopDays), sum((r) => r.lateCount), sum((r) => r.lateDeductionDays), sum((r) => r.netPayableDays), sum((r) => r.netLopDays), sum((r) => r.daysWorked), hmZero(sum((r) => r.otWorkingMinutes)), hmZero(sum((r) => r.otOffDayMinutes)), sum((r) => r.compOffDays)],
      }],
    });
  }

  if (input.kind === "punches") {
    const raw = await prisma.rawPunch.findMany({ where: { tenantId, isIllegal: false, punchLocal: { gte: dbDate(period.from), lt: dbDate(addDay(period.to)) } }, orderBy: { punchLocal: "asc" }, take: 200_000 });
    const ident = await prisma.employeeBiometricIdentity.findMany({ where: { tenantId }, select: { employeeId: true, ebioCode: true } });
    const codeOwner = new Map(ident.map((i) => [i.ebioCode, i.employeeId]));
    const empBy = new Map(emps.map((e) => [e.id, e]));
    const filtered = !!(input.branchId || input.departmentId || input.employee);
    const rows: RCell[][] = [];
    let phone = 0, unlinked = 0;
    for (const r of raw) {
      const eid = r.employeeId ?? (r.ebioCode ? codeOwner.get(r.ebioCode) : undefined);
      const e = eid ? empBy.get(eid) : undefined;
      if (filtered && !e) continue;
      if (r.source === "MOBILE") phone++;
      if (!eid) unlinked++;
      rows.push([ymd(r.punchLocal), t12(r.punchLocal), r.ebioCode ?? "", e?.code ?? "", e?.fullName ?? (eid ? "" : "Not linked"), r.source === "MOBILE" ? "Phone" : "Machine", r.deviceName ?? r.deviceSerial ?? "", r.direction ?? "", r.flags.join(" ")]);
    }
    return ok({
      ...base,
      tiles: [{ label: "Punches", value: rows.length }, { label: "From phones", value: phone }, { label: "From machines", value: rows.length - phone }, { label: "Not linked to anyone", value: unlinked, tone: unlinked ? "absent" : undefined }],
      sheets: [{ name: "Punches", title: title("Raw punches"), columns: [col("Date"), col("Time"), col("Machine id"), col("Code"), col("Name"), col("From"), col("Machine or place"), col("Direction"), col("Notes")], rows }],
    });
  }

  const ids = emps.map((e) => e.id);
  const { days, by, shiftName } = await loadDays(tenantId, ids, period.from, period.to);
  const empBy = new Map(emps.map((e) => [e.id, e]));
  const counted = days.filter((d) => ymd(d.attendanceDate) <= today && !OUTSIDE.has(d.status));

  // ── daily ──
  if (input.kind === "daily") {
    const one = period.period === "day";
    const rows: RCell[][] = [];
    const tones: (Tone | null)[][] = [];
    const statusCol = one ? 5 : 6;
    const push = (e: Emp, date: string, d: Day | undefined) => {
      const cells: RCell[] = [
        ...(one ? [] : [shortDate(date, { weekday: true, year: false })]),
        e.code, e.fullName, e.branch, e.department, d ? STATUS_LABEL[d.status] ?? d.status : "Not worked out yet",
        d ? dayCode(d.status, d.statusCode) : "", shiftName(d), t12(d?.firstInLocal), t12(d?.lastOutLocal), hm(d?.workedMinutes),
        d?.lateInMinutes || "", d?.earlyOutMinutes || "", hm(d?.otMinutes), sourceLabel(d?.firstInSource), sourceLabel(d?.lastOutSource), d?.punchCount || "", d?.isRegularised ? "Yes" : "",
      ];
      rows.push(cells);
      const t: (Tone | null)[] = cells.map(() => null);
      t[statusCol - 1] = toneFor(d?.status);
      t[statusCol] = toneFor(d?.status);
      tones.push(t);
    };
    if (one) {
      for (const e of emps) {
        const d = by.get(`${e.id}|${period.from}`);
        if (d && OUTSIDE.has(d.status)) continue;
        push(e, period.from, d);
      }
    } else {
      for (const d of days) if (!OUTSIDE.has(d.status)) push(empBy.get(d.employeeId)!, ymd(d.attendanceDate), d);
    }
    const columns = [
      ...(one ? [] : [col("Date")]), col("Code"), col("Name"), col("Branch"), col("Department"), col("Status"), col("Code", "center", 6), col("Shift"),
      col("In", "center"), col("Out", "center"), col("Hours", "center"), col("Late by\n(min)", "int"), col("Left early\nby (min)", "int"), col("OT\n(h:mm)", "center"),
      col("In from"), col("Out from"), col("Punches", "int"), col("Fixed by\nrequest", "center"),
    ];
    return ok({
      ...base, legend: true,
      lines: one ? base.lines : [...base.lines, "Counts in the boxes are person-days."],
      tiles: statusTiles(counted, one ? emps.length : undefined),
      sheets: [{ name: "Daily attendance", title: title("Daily attendance"), columns, rows, tones, freezeColumns: one ? 2 : 3 }],
    });
  }

  // ── muster ──
  if (input.kind === "muster") {
    const dates = period.dates;
    const head = [col("Code"), col("Name"), col("Designation"), ...dates.map((d) => col(`${d.slice(8, 10)}\n${weekdayShort(d).slice(0, 2)}`, "center", 4.5)),
      col("P", "decimal", 5), col("A", "int", 5), col("HD", "int", 5), col("MP", "int", 5), col("L", "int", 5), col("WO", "int", 5), col("H", "int", 5), col("OD", "int", 5), col("Late", "int", 5), col("OT\nh:mm", "center", 7), col("Payable\ndays", "decimal", 8)];
    const rows: RCell[][] = [];
    const tones: (Tone | null)[][] = [];
    const presentEachDay = dates.map(() => 0);
    const sums = { p: 0, a: 0, hd: 0, mp: 0, l: 0, wo: 0, h: 0, od: 0, late: 0, ot: 0, pay: 0 };
    for (const e of emps) {
      const ds = dates.map((d) => by.get(`${e.id}|${d}`));
      const t = summarise(ds.filter((d): d is Day => !!d && ymd(d.attendanceDate) <= today));
      ds.forEach((d, i) => { if (d && PRESENT_LIKE.has(d.status)) presentEachDay[i]++; });
      rows.push([e.code, e.fullName, e.designation, ...ds.map((d) => dayCode(d?.status, d?.statusCode)), t.p, t.a, t.hd, t.mp, t.l, t.wo, t.h, t.od, t.late, hm(t.ot), t.pay]);
      tones.push([null, null, null, ...ds.map((d) => toneFor(d?.status)), ...Array(11).fill(null)]);
      sums.p += t.p; sums.a += t.a; sums.hd += t.hd; sums.mp += t.mp; sums.l += t.l; sums.wo += t.wo; sums.h += t.h; sums.od += t.od; sums.late += t.late; sums.ot += t.ot; sums.pay += t.pay;
    }
    return ok({
      ...base, legend: true, signatures: ["Prepared by", "Checked by (site in-charge)", "Approved by (HR)"],
      tiles: [{ label: "People", value: emps.length }, { label: "Present days", value: round2(sums.p), tone: "present" }, { label: "Absent days", value: sums.a, tone: "absent" }, { label: "Half days", value: sums.hd, tone: "half" }, { label: "Missed punches", value: sums.mp, tone: "missed" }, { label: "Payable days", value: round2(sums.pay) }],
      sheets: [{
        name: "Muster", title: title("Monthly muster"), columns: head, rows, tones, freezeColumns: 2,
        totals: ["", "Present each day", "", ...presentEachDay, round2(sums.p), sums.a, sums.hd, sums.mp, sums.l, sums.wo, sums.h, sums.od, sums.late, hmZero(sums.ot), round2(sums.pay)],
        footer: ["P counts present, on duty, work from home and worked off days. Half days count 0.5 in Payable."],
      }],
    });
  }

  // ── weekly ──
  if (input.kind === "weekly") {
    const dates = period.dates;
    const columns = [col("Code"), col("Name"), col("Branch"), ...dates.map((d) => col(`${weekdayShort(d)}\n${shortDate(d, { year: false })}`, "center", 10)),
      col("Present\ndays", "decimal"), col("Absent", "int"), col("Leave", "int"), col("Week off\nholiday", "int"), col("Hours\nworked", "center"), col("Late", "int"), col("OT\nh:mm", "center")];
    const rows: RCell[][] = [];
    const tones: (Tone | null)[][] = [];
    let hours = 0, pres = 0, abs = 0, late = 0;
    for (const e of emps) {
      const ds = dates.map((d) => by.get(`${e.id}|${d}`));
      const t = summarise(ds.filter((d): d is Day => !!d && ymd(d.attendanceDate) <= today));
      const present = round2(t.p + t.hd * 0.5);
      hours += t.worked; pres += present; abs += t.a; late += t.late;
      rows.push([e.code, e.fullName, e.branch, ...ds.map((d) => (d ? [dayCode(d.status, d.statusCode), hm(d.workedMinutes)].filter(Boolean).join(" ") : "")), present, t.a, t.l, t.wo + t.h, hmZero(t.worked), t.late, hm(t.ot)]);
      tones.push([null, null, null, ...ds.map((d) => toneFor(d?.status)), ...Array(7).fill(null)]);
    }
    return ok({
      ...base, legend: true,
      tiles: [{ label: "People", value: emps.length }, { label: "Present days", value: round2(pres), tone: "present" }, { label: "Absent days", value: abs, tone: "absent" }, { label: "Late marks", value: late, tone: "half" }, { label: "Hours worked", value: hmZero(hours) }],
      sheets: [{ name: "Weekly", title: title("Weekly attendance"), columns, rows, tones, freezeColumns: 2, footer: ["Each day shows the status and the hours worked. Present days count half days as 0.5."] }],
    });
  }

  // ── exception reports: late, absent, missed, overtime ──
  if (input.kind === "late" || input.kind === "absent" || input.kind === "missed" || input.kind === "overtime") {
    const pick = (d: Day) =>
      input.kind === "late" ? d.isLate || d.isEarlyOut
      : input.kind === "absent" ? d.status === "ABSENT"
      : input.kind === "missed" ? isMissed(d)
      : d.otMinutes > 0;
    const list = counted.filter(pick);
    const one = period.period === "day";
    const dateCol = one ? [] : [col("Date")];
    const dateCell = (d: Day): RCell[] => (one ? [] : [shortDate(ymd(d.attendanceDate), { weekday: true, year: false })]);
    const who = (d: Day) => { const e = empBy.get(d.employeeId)!; return [e.code, e.fullName, e.branch] as RCell[]; };
    const people = new Map<string, Day[]>();
    for (const d of list) people.set(d.employeeId, [...(people.get(d.employeeId) ?? []), d]);
    const personRows = [...people.entries()].map(([id, ds]) => ({ e: empBy.get(id)!, ds }));

    let detail: RSheet, perPerson: RSheet | null = null, tiles: ReportTile[];
    if (input.kind === "late") {
      const lateDays = list.filter((d) => d.isLate), earlyDays = list.filter((d) => d.isEarlyOut);
      detail = {
        name: "Late and early", title: title(TITLES.late), freezeColumns: one ? 2 : 3,
        columns: [...dateCol, col("Code"), col("Name"), col("Branch"), col("Shift"), col("In", "center"), col("Out", "center"), col("Late by\n(min)", "int"), col("Left early\nby (min)", "int"), col("Hours", "center"), col("Fixed by\nrequest", "center")],
        rows: list.map((d) => [...dateCell(d), ...who(d), shiftName(d), t12(d.firstInLocal), t12(d.lastOutLocal), d.isLate ? d.lateInMinutes : "", d.isEarlyOut ? d.earlyOutMinutes : "", hm(d.workedMinutes), d.isRegularised ? "Yes" : ""]),
      };
      personRows.sort((a, b) => b.ds.filter((d) => d.isLate).length - a.ds.filter((d) => d.isLate).length || a.e.code.localeCompare(b.e.code));
      perPerson = {
        name: "By person", title: title(`${TITLES.late} by person`),
        columns: [col("Code"), col("Name"), col("Branch"), col("Late\ndays", "int"), col("Late in all\n(h:mm)", "center"), col("Most late\n(min)", "int"), col("Left early\ndays", "int"), col("Early in all\n(h:mm)", "center")],
        rows: personRows.map(({ e, ds }) => {
          const l = ds.filter((d) => d.isLate), x = ds.filter((d) => d.isEarlyOut);
          return [e.code, e.fullName, e.branch, l.length, hmZero(l.reduce((s, d) => s + d.lateInMinutes, 0)), l.length ? Math.max(...l.map((d) => d.lateInMinutes)) : "", x.length, hmZero(x.reduce((s, d) => s + d.earlyOutMinutes, 0))];
        }),
      };
      tiles = [{ label: "Late days", value: lateDays.length, tone: "half" }, { label: "Left early", value: earlyDays.length, tone: "half" }, { label: "People", value: people.size }, { label: "Fixed by request", value: list.filter((d) => d.isRegularised).length }];
    } else if (input.kind === "absent") {
      detail = {
        name: "Absent", title: title(TITLES.absent), freezeColumns: one ? 2 : 3,
        columns: [...dateCol, col("Code"), col("Name"), col("Branch"), col("Department"), col("Designation"), col("Shift"), col("Punches", "int")],
        rows: list.map((d) => { const e = empBy.get(d.employeeId)!; return [...dateCell(d), e.code, e.fullName, e.branch, e.department, e.designation, shiftName(d), d.punchCount || ""]; }),
      };
      personRows.sort((a, b) => b.ds.length - a.ds.length || a.e.code.localeCompare(b.e.code));
      perPerson = {
        name: "By person", title: title(`${TITLES.absent} by person`),
        columns: [col("Code"), col("Name"), col("Branch"), col("Absent\ndays", "int"), col("Longest run\n(days)", "int"), col("Dates", "text", 50)],
        rows: personRows.map(({ e, ds }) => [e.code, e.fullName, e.branch, ds.length, longestRun(ds.map((d) => ymd(d.attendanceDate))), ds.map((d) => shortDate(ymd(d.attendanceDate), { year: false })).join(", ")]),
      };
      tiles = [{ label: "Absent days", value: list.length, tone: "absent" }, { label: "People", value: people.size }, { label: "Absent 3 or more days", value: personRows.filter((p) => p.ds.length >= 3).length, tone: "absent" }];
    } else if (input.kind === "missed") {
      detail = {
        name: "Missed punches", title: title(TITLES.missed), freezeColumns: one ? 2 : 3,
        columns: [...dateCol, col("Code"), col("Name"), col("Branch"), col("Status now"), col("Shift"), col("In", "center"), col("Out", "center"), col("Punches", "int"), col("Fixed by\nrequest", "center")],
        rows: list.map((d) => [...dateCell(d), ...who(d), STATUS_LABEL[d.status] ?? d.status, shiftName(d), t12(d.firstInLocal), t12(d.lastOutLocal), d.punchCount || "", d.isRegularised ? "Yes" : "Not yet"]),
      };
      const open = list.filter((d) => !d.isRegularised && d.status === "MISSED_PUNCH").length;
      personRows.sort((a, b) => b.ds.length - a.ds.length || a.e.code.localeCompare(b.e.code));
      perPerson = {
        name: "By person", title: title(`${TITLES.missed} by person`),
        columns: [col("Code"), col("Name"), col("Branch"), col("Missed\npunch days", "int"), col("Fixed", "int"), col("Not fixed", "int")],
        rows: personRows.map(({ e, ds }) => [e.code, e.fullName, e.branch, ds.length, ds.filter((d) => d.isRegularised).length, ds.filter((d) => !d.isRegularised).length]),
      };
      tiles = [{ label: "Missed punch days", value: list.length, tone: "missed" }, { label: "Still not fixed", value: open, tone: open ? "absent" : undefined }, { label: "People", value: people.size }];
    } else {
      const total = list.reduce((s, d) => s + d.otMinutes, 0);
      const approved = list.reduce((s, d) => s + (d.otApprovedMinutes ?? 0), 0);
      detail = {
        name: "Overtime", title: title(TITLES.overtime), freezeColumns: one ? 2 : 3,
        columns: [...dateCol, col("Code"), col("Name"), col("Branch"), col("Day"), col("Shift"), col("In", "center"), col("Out", "center"), col("Hours", "center"), col("OT\n(h:mm)", "center"), col("OT approved\n(h:mm)", "center")],
        rows: list.map((d) => [...dateCell(d), ...who(d), dayTypeLabel(d.dayType), shiftName(d), t12(d.firstInLocal), t12(d.lastOutLocal), hm(d.workedMinutes), hm(d.otMinutes), d.otApprovedMinutes == null ? "" : hmZero(d.otApprovedMinutes)]),
        totals: [...(one ? [] : ["Total"]), ...(one ? ["Total"] : [""]), "", "", "", "", "", "", hmZero(list.reduce((s, d) => s + d.workedMinutes, 0)), hmZero(total), hmZero(approved)],
      };
      personRows.sort((a, b) => b.ds.reduce((s, d) => s + d.otMinutes, 0) - a.ds.reduce((s, d) => s + d.otMinutes, 0));
      perPerson = {
        name: "By person", title: title(`${TITLES.overtime} by person`),
        columns: [col("Code"), col("Name"), col("Branch"), col("OT days", "int"), col("OT on working\ndays (h:mm)", "center"), col("OT on off days\n(h:mm)", "center"), col("OT in all\n(h:mm)", "center"), col("Approved\n(h:mm)", "center")],
        rows: personRows.map(({ e, ds }) => {
          const work = ds.filter((d) => d.dayType === "WORKING").reduce((s, d) => s + d.otMinutes, 0);
          const all_ = ds.reduce((s, d) => s + d.otMinutes, 0);
          return [e.code, e.fullName, e.branch, ds.length, hmZero(work), hmZero(all_ - work), hmZero(all_), hmZero(ds.reduce((s, d) => s + (d.otApprovedMinutes ?? 0), 0))];
        }),
      };
      tiles = [{ label: "OT hours", value: hmZero(total), tone: "duty" }, { label: "Approved", value: hmZero(approved) }, { label: "OT days", value: list.length }, { label: "People", value: people.size }];
    }
    const sheets = [detail, ...(perPerson && !one ? [perPerson] : [])];
    return ok({ ...base, tiles, sheets });
  }

  // ── sites ──
  const one = period.period === "day";
  type Agg = { site: string; type: string; people: Set<string>; p: number; hd: number; a: number; mp: number; l: number; od: number; off: number; late: number; none: number; work: number };
  const blank = (site: string, type: string): Agg => ({ site, type, people: new Set(), p: 0, hd: 0, a: 0, mp: 0, l: 0, od: 0, off: 0, late: 0, none: 0, work: 0 });
  const add = (g: Agg, e: Emp, d: Day | undefined) => {
    g.people.add(e.id);
    if (!d) { g.none++; return; }
    if (OUTSIDE.has(d.status)) return;
    if (d.status === "ON_DUTY" || d.status === "WORK_FROM_HOME") g.od++;
    else if (PRESENT_LIKE.has(d.status)) g.p++;
    else if (d.status === "HALF_DAY") g.hd++;
    else if (d.status === "ABSENT") g.a++;
    else if (d.status === "MISSED_PUNCH") g.mp++;
    else if (d.status === "ON_LEAVE") g.l++;
    else if (OFF_LIKE.has(d.status)) g.off++;
    if (d.isLate) g.late++;
    if (!OFF_LIKE.has(d.status)) g.work++;
  };
  const TYPE: Record<string, string> = { OFFICE: "Office", FACTORY: "Factory", PROJECT_SITE: "Project site", WAREHOUSE: "Warehouse" };
  const siteKey = (e: Emp) => e.branchId ?? "none";
  const sites = new Map<string, Agg>();
  const perDay = new Map<string, Agg>();
  const pastDates = period.dates.filter((d) => d <= today);
  for (const e of emps) {
    const k = siteKey(e);
    if (!sites.has(k)) sites.set(k, blank(e.branch || "No branch", TYPE[e.branchType ?? ""] ?? ""));
    for (const date of pastDates) {
      const d = by.get(`${e.id}|${date}`);
      if (e.dateOfJoining && ymd(e.dateOfJoining) > date) continue;
      add(sites.get(k)!, e, d);
      if (!one) {
        const dk = `${date}|${k}`;
        if (!perDay.has(dk)) perDay.set(dk, blank(e.branch || "No branch", ""));
        add(perDay.get(dk)!, e, d);
      }
    }
    if (!pastDates.length) sites.get(k)!.people.add(e.id);
  }
  const ordered = [...sites.values()].sort((a, b) => a.site.localeCompare(b.site));
  const tot = ordered.reduce((t, g) => { for (const f of ["p", "hd", "a", "mp", "l", "od", "off", "late", "none", "work"] as const) t[f] += g[f]; g.people.forEach((p) => t.people.add(p)); return t; }, blank("All sites", ""));
  const presentShare = (g: Agg) => pct(g.p + g.od + g.hd * 0.5, g.work);
  const siteCols = [col("Site"), col("Type"), col("People", "int"), col("Present", "int"), col("On duty", "int"), col("Half day", "int"), col("Absent", "int"), col("Missed\npunch", "int"), col("On leave", "int"), col("Week off\nholiday", "int"), col("Not worked\nout yet", "int"), col("Late", "int"), col("Present %", "center")];
  const siteRow = (g: Agg): RCell[] => [g.site, g.type, g.people.size, g.p, g.od, g.hd, g.a, g.mp, g.l, g.off, g.none, g.late, presentShare(g)];
  const sheets: RSheet[] = [{
    name: "By site", title: title(TITLES.sites), columns: siteCols, rows: ordered.map(siteRow), totals: siteRow(tot), freezeColumns: 1,
    footer: [one ? "" : "Counts are person-days for the period.", "Present % = (present + on duty + half of half days) ÷ working days. Week offs and holidays aren't counted."].filter(Boolean),
  }];
  if (!one) {
    const dayRows = [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, g]) => [shortDate(k.slice(0, 10), { weekday: true, year: false }), ...siteRow(g).filter((_, i) => i !== 1)]);
    sheets.push({ name: "Day by day", title: title(`${TITLES.sites}, day by day`), columns: [col("Date"), ...siteCols.filter((_, i) => i !== 1)], rows: dayRows, freezeColumns: 2 });
  }
  return ok({
    ...base,
    tiles: [{ label: "Sites", value: ordered.length }, { label: "People", value: tot.people.size }, { label: one ? "Present" : "Present days", value: tot.p + tot.od, tone: "present" }, { label: one ? "Absent" : "Absent days", value: tot.a, tone: "absent" }, { label: "Present %", value: presentShare(tot) || "–" }],
    sheets,
  });
}

function addDay(s: string) {
  return new Date(dbDate(s).getTime() + 86_400_000).toISOString().slice(0, 10);
}

function longestRun(dates: string[]): number {
  const s = [...new Set(dates)].sort();
  let best = s.length ? 1 : 0, run = 1;
  for (let i = 1; i < s.length; i++) {
    run = addDay(s[i - 1]) === s[i] ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

function summarise(ds: Day[]) {
  const t = { p: 0, a: 0, hd: 0, mp: 0, l: 0, wo: 0, h: 0, od: 0, late: 0, ot: 0, worked: 0, pay: 0 };
  for (const d of ds) {
    if (d.status === "ON_DUTY" || d.status === "WORK_FROM_HOME") { t.od++; t.p++; }
    else if (PRESENT_LIKE.has(d.status)) t.p++;
    else if (d.status === "ABSENT") t.a++;
    else if (d.status === "HALF_DAY") t.hd++;
    else if (d.status === "MISSED_PUNCH") t.mp++;
    else if (d.status === "ON_LEAVE") t.l++;
    else if (d.status === "WEEKLY_OFF") t.wo++;
    else if (d.status === "HOLIDAY") t.h++;
    if (d.isLate) t.late++;
    t.ot += d.otMinutes;
    t.worked += d.workedMinutes;
    t.pay += Number(d.payableValue);
  }
  t.pay = round2(t.pay);
  return t;
}

function statusTiles(ds: Day[], people?: number): ReportTile[] {
  const t = summarise(ds);
  return [
    ...(people !== undefined ? [{ label: "People", value: people }] : []),
    { label: "Present", value: t.p, tone: "present" as const },
    { label: "Half day", value: t.hd, tone: "half" as const },
    { label: "Absent", value: t.a, tone: "absent" as const },
    { label: "Missed punch", value: t.mp, tone: "missed" as const },
    { label: "On leave", value: t.l, tone: "leave" as const },
    { label: "Week off, holiday", value: t.wo + t.h, tone: "off" as const },
    { label: "Late", value: t.late, tone: "half" as const },
  ];
}

// ─── CSV ────────────────────────────────────────────────────────────────────

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // spreadsheet formula injection
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The report's main table as CSV (Excel holds every table). */
export function reportCsv(doc: ReportDoc): string {
  const s = doc.sheets[0];
  if (!s) return "\ufeff";
  const rows: RCell[][] = [s.columns.map((c) => c.header.replace(/\n/g, " ")), ...s.rows, ...(s.totals ? [s.totals] : [])];
  return "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

// ─── monthly photo sheet ────────────────────────────────────────────────────

export type PhotoDayCell = { date: string; day: number; code: string; tone: Tone | null; inAt: string; outAt: string; hours: string; late: boolean; fixed: boolean; future: boolean };
export type PhotoPerson = {
  id: string; code: string; name: string; designation: string; department: string; branch: string; biometricCode: string | null;
  joined: string | null; photoUrl: string | null; shifts: string; weeks: (PhotoDayCell | null)[][];
  totals: { label: string; value: string | number; tone?: Tone }[];
};
export type PhotoSheet = { company: string; month: string; monthLabel: string; scopeLabel: string; madeOn: string; people: PhotoPerson[] };

export const PHOTO_SHEET_MAX = 400;

export async function buildPhotoSheet(ctx: AppContext, input: Omit<ReportInput, "kind">): Promise<Result<PhotoSheet>> {
  if (!can(ctx.roles, "attendance.all") && !can(ctx.roles, "attendance.team")) return fail(403, NO_ACCESS);
  const today = istToday();
  const pr = resolvePeriod(input, today, "month");
  if (!pr.ok) return fail(400, pr.error);
  const { from, to } = pr.value;
  const ym = from.slice(0, 7);
  const scope = await loadScope(ctx, input, from, to);
  if (!scope.ok) return scope;
  const { emps, label } = scope.data;
  if (emps.length > PHOTO_SHEET_MAX) return fail(400, `That's ${emps.length} people, more than ${PHOTO_SHEET_MAX} pages. Pick a branch or a department.`);
  const { by, shiftName } = await loadDays(ctx.tenant.id, emps.map((e) => e.id), from, to);
  const weeks = monthWeeks(ym);
  const people: PhotoPerson[] = emps.map((e) => {
    const shifts = new Set<string>();
    const ds: Day[] = [];
    const grid = weeks.map((row) => row.map((date): PhotoDayCell | null => {
      if (!date) return null;
      const d = by.get(`${e.id}|${date}`);
      if (d) { const s = shiftName(d); if (s) shifts.add(s); if (date <= today) ds.push(d); }
      return {
        date, day: Number(date.slice(8)), code: dayCode(d?.status, d?.statusCode), tone: toneFor(d?.status), inAt: t12s(d?.firstInLocal), outAt: t12s(d?.lastOutLocal),
        hours: hm(d?.workedMinutes), late: !!d?.isLate, fixed: !!d?.isRegularised, future: date > today,
      };
    }));
    const t = summarise(ds.filter((d) => !OUTSIDE.has(d.status)));
    return {
      id: e.id, code: e.code, name: e.fullName, designation: e.designation, department: e.department, branch: e.branch, biometricCode: e.biometricCode,
      joined: e.dateOfJoining ? shortDate(ymd(e.dateOfJoining)) : null, photoUrl: e.photoUrl, shifts: [...shifts].join(", "), weeks: grid,
      totals: [
        { label: "Present", value: t.p, tone: "present" }, { label: "Half day", value: t.hd, tone: "half" }, { label: "Absent", value: t.a, tone: "absent" },
        { label: "Missed punch", value: t.mp, tone: "missed" }, { label: "Leave", value: t.l, tone: "leave" }, { label: "Week off", value: t.wo, tone: "off" },
        { label: "Holiday", value: t.h, tone: "off" }, { label: "Late", value: t.late }, { label: "Hours worked", value: hmZero(t.worked) },
        { label: "Overtime", value: hmZero(t.ot) }, { label: "Payable days", value: t.pay },
      ],
    };
  });
  return ok({ company: ctx.tenant.name, month: ym, monthLabel: monthLabel(ym), scopeLabel: label, madeOn: nowIst(), people });
}
