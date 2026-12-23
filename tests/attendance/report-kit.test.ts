// Attendance reports (src/lib/services/attendance/report-kit.ts) and employee photos
// (src/lib/services/employee-photos.ts) against the test database: who sees whom, what each report counts,
// and that every report comes out as CSV and Excel.
import { beforeAll, describe, expect, it } from "vitest";
import type { AttendanceDayStatus } from "@prisma/client";
import { createTenant, createUser, prisma, resetDb, type TestTenant } from "../helpers/db";
import { contextForUser } from "@/lib/services/payroll/context-for";
import { REPORT_KINDS, buildPhotoSheet, buildReport, reportCsv } from "@/lib/services/attendance/report-kit";
import { writeReportXlsx } from "@/lib/export/xlsx-report";
import { readPhoto, removePhoto, savePhoto } from "@/lib/services/employee-photos";

let t: TestTenant;
let ids: { hr: string; sup: string; a: string; b: string; other: string; empA: string; codeA: string; siteB: string; siteA: string };

const wall = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

async function day(employeeId: string, date: string, status: AttendanceDayStatus, code: string, extra: Record<string, unknown> = {}) {
  const pay = status === "ABSENT" ? 0 : status === "HALF_DAY" ? 0.5 : 1;
  await prisma.attendanceDay.create({
    data: { tenantId: t.tenant.id, employeeId, attendanceDate: new Date(`${date}T00:00:00.000Z`), status, statusCode: code, payableValue: pay, lopValue: 1 - pay, ...extra },
  });
}

beforeAll(async () => {
  await resetDb();
  t = await createTenant();
  const siteA = await prisma.branch.create({ data: { tenantId: t.tenant.id, legalEntityId: t.legalEntity.id, name: "Head Office", code: "HO", stateCode: "MH" } });
  const siteB = await prisma.branch.create({ data: { tenantId: t.tenant.id, legalEntityId: t.legalEntity.id, name: "Metro Site", code: "MS", stateCode: "MH", type: "PROJECT_SITE" } });
  const hr = await createUser(t, { roles: ["HR_ADMIN"], withEmployee: true, name: "HR Person" });
  const sup = await createUser(t, { withEmployee: true, name: "Site Supervisor" });
  const a = await createUser(t, { withEmployee: true, managerId: sup.employeeId, name: "Team Member A" });
  const b = await createUser(t, { withEmployee: true, managerId: sup.employeeId, name: "Team Member B" });
  const other = await createUser(t, { withEmployee: true, name: "Someone Else" });
  await prisma.employee.updateMany({ where: { id: { in: [a.employeeId!, b.employeeId!] } }, data: { branchId: siteB.id } });
  await prisma.employee.updateMany({ where: { id: { in: [hr.employeeId!, sup.employeeId!, other.employeeId!] } }, data: { branchId: siteA.id } });
  const empA = await prisma.employee.findUniqueOrThrow({ where: { id: a.employeeId! } });
  const shift = await prisma.shift.create({ data: { tenantId: t.tenant.id, code: "GEN", name: "General 9:00–18:00", startTime: "09:00", endTime: "18:00" } });
  ids = { hr: hr.id, sup: sup.id, a: a.id, b: b.id, other: other.id, empA: empA.id, codeA: empA.code, siteA: siteA.id, siteB: siteB.id };

  const A = empA.id, B = b.employeeId!, O = other.employeeId!;
  // 1 Nov 2026 is a Sunday.
  await day(A, "2026-11-01", "WEEKLY_OFF", "WO");
  await day(A, "2026-11-02", "PRESENT", "P", { shiftId: shift.id, firstInLocal: wall("2026-11-02", "09:12"), lastOutLocal: wall("2026-11-02", "18:30"), firstInSource: "DEVICE", lastOutSource: "MOBILE", punchCount: 2, workedMinutes: 558, isLate: true, lateInMinutes: 12 });
  await day(A, "2026-11-03", "ABSENT", "A");
  await day(A, "2026-11-04", "MISSED_PUNCH", "MP", { isMissedPunch: true, firstInLocal: wall("2026-11-04", "09:00"), punchCount: 1 });
  await day(A, "2026-11-05", "HALF_DAY", "HD", { workedMinutes: 260 });
  await day(A, "2026-11-06", "PRESENT", "P", { workedMinutes: 630, otMinutes: 90, otApprovedMinutes: 60 });
  await day(A, "2026-11-09", "ON_LEAVE", "CL", { leaveTypeCode: "CL" });
  await day(B, "2026-11-02", "ABSENT", "A");
  await day(B, "2026-11-03", "ABSENT", "A");
  await day(O, "2026-11-02", "PRESENT", "P", { workedMinutes: 480, isEarlyOut: true, earlyOutMinutes: 20 });
});

const ctx = (userId: string) => contextForUser(userId);

describe("attendance reports", () => {
  it("daily for one day lists everyone for HR and only the team for a supervisor", async () => {
    const hr = await buildReport(await ctx(ids.hr), { kind: "daily", period: "day", date: "2026-11-02" });
    expect(hr.ok).toBe(true);
    if (!hr.ok) return;
    const s = hr.data.sheets[0];
    expect(s.rows).toHaveLength(5);
    const rowA = s.rows.find((r) => r[0] === ids.codeA)!;
    expect(rowA).toEqual(expect.arrayContaining(["Team Member A", "Metro Site", "Present", "P", "General 9:00–18:00", "9:12 AM", "6:30 PM", "9:18", 12, "Machine", "Phone", 2]));
    expect(s.tones![s.rows.indexOf(rowA)][5]).toBe("present");
    expect(s.rows.filter((r) => r[4] === "Not worked out yet")).toHaveLength(2);
    expect(hr.data.tiles.find((x) => x.label === "Late")!.value).toBe(1);

    const sup = await buildReport(await ctx(ids.sup), { kind: "daily", period: "day", date: "2026-11-02" });
    expect(sup.ok && sup.data.sheets[0].rows.map((r) => r[1]).sort()).toEqual(["Team Member A", "Team Member B"]);
    expect(sup.ok && sup.data.scopeLabel).toBe("My team");
  });

  it("keeps the payroll summary and raw punches for HR", async () => {
    const s = await ctx(ids.sup);
    for (const kind of ["summary", "punches"] as const) expect((await buildReport(s, { kind, month: "2026-11" })).ok).toBe(false);
    const plain = await buildReport(await ctx(ids.other), { kind: "daily" });
    expect(plain.ok || plain.status).toBe(403);
    const summary = await buildReport(await ctx(ids.hr), { kind: "summary", month: "2026-11" });
    expect(!summary.ok && summary.status).toBe(409); // the month was never locked
  });

  it("muster counts the month per person and present each day", async () => {
    const r = await buildReport(await ctx(ids.hr), { kind: "muster", period: "day", date: "2026-11-18", branchId: ids.siteB });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.period).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    const s = r.data.sheets[0];
    expect(s.columns).toHaveLength(3 + 30 + 11);
    const a = s.rows.find((x) => x[0] === ids.codeA)!;
    expect(a.slice(3, 12)).toEqual(["WO", "P", "A", "MP", "HD", "P", "", "", "CL"]);
    // P, A, HD, MP, L, WO, H, OD, Late, OT, Payable
    expect(a.slice(33)).toEqual([2, 1, 1, 1, 1, 1, 0, 0, 1, "1:30", 5.5]);
    expect(s.totals![4]).toBe(1); // 2 Nov: A present, B absent
    expect(r.data.scopeLabel).toBe("Metro Site");
    expect(r.data.signatures).toHaveLength(3);
  });

  it("weekly runs Monday to Sunday with status and hours", async () => {
    const r = await buildReport(await ctx(ids.hr), { kind: "weekly", date: "2026-11-04", employee: ids.codeA.toLowerCase() });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.period).toMatchObject({ from: "2026-11-02", to: "2026-11-08" });
    const row = r.data.sheets[0].rows[0];
    expect(row.slice(3, 10)).toEqual(["P 9:18", "A", "MP", "HD 4:20", "P 10:30", "", ""]);
    expect(row[10]).toBe(2.5); // two present days and a half day
  });

  it("exception reports pick the right days and sum per person", async () => {
    const hr = await ctx(ids.hr);
    const month = { period: "month", date: "2026-11" };
    const late = await buildReport(hr, { kind: "late", ...month });
    expect(late.ok && late.data.sheets[0].rows).toHaveLength(2);
    expect(late.ok && late.data.sheets[1].rows[0]).toEqual([ids.codeA, "Team Member A", "Metro Site", 1, "0:12", 12, 0, "0:00"]);
    const absent = await buildReport(hr, { kind: "absent", ...month });
    expect(absent.ok && absent.data.sheets[1].rows[0].slice(1, 5)).toEqual(["Team Member B", "Metro Site", 2, 2]);
    const missed = await buildReport(hr, { kind: "missed", ...month });
    expect(missed.ok && missed.data.tiles[0].value).toBe(1);
    const ot = await buildReport(hr, { kind: "overtime", ...month });
    expect(ot.ok && ot.data.sheets[1].rows[0]).toEqual([ids.codeA, "Team Member A", "Metro Site", 1, "1:30", "0:00", "1:30", "1:00"]);
  });

  it("site summary counts each site and the whole company", async () => {
    const r = await buildReport(await ctx(ids.hr), { kind: "sites", period: "day", date: "2026-11-02" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.data.sheets[0];
    expect(s.rows).toHaveLength(2);
    const metro = s.rows.find((x) => x[0] === "Metro Site")!;
    // Site, type, people, present, on duty, half, absent, missed, leave, off, not worked out, late, present %
    expect(metro).toEqual(["Metro Site", "Project site", 2, 1, 0, 0, 1, 0, 0, 0, 0, 1, "50%"]);
    expect(s.totals!.slice(2, 4)).toEqual([5, 2]);
    const month = await buildReport(await ctx(ids.hr), { kind: "sites", month: "2026-11" });
    expect(month.ok && month.data.sheets.map((x) => x.name)).toEqual(["By site", "Day by day"]);
  });

  it("every report comes out as CSV and Excel", async () => {
    const hr = await ctx(ids.hr);
    for (const kind of REPORT_KINDS) {
      if (kind === "summary") continue;
      const r = await buildReport(hr, { kind, period: "month", date: "2026-11" });
      expect(r.ok, kind).toBe(true);
      if (!r.ok) continue;
      expect(reportCsv(r.data).startsWith("\ufeff")).toBe(true);
      const xlsx = writeReportXlsx(r.data.sheets);
      expect(xlsx.subarray(0, 2).toString()).toBe("PK");
    }
  });

  it("photo sheet gives one calendar page per person", async () => {
    const r = await buildPhotoSheet(await ctx(ids.hr), { month: "2026-11", employee: ids.codeA });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.people).toHaveLength(1);
    const p = r.data.people[0];
    expect(p.weeks).toHaveLength(6);
    const mon2 = p.weeks[1][0]!;
    expect(mon2).toMatchObject({ date: "2026-11-02", code: "P", tone: "present", inAt: "9:12a", outAt: "6:30p", hours: "9:18", late: true });
    expect(p.totals.find((x) => x.label === "Payable days")!.value).toBe(5.5);
    const team = await buildPhotoSheet(await ctx(ids.sup), { month: "2026-11" });
    expect(team.ok && team.data.people.map((x) => x.name).sort()).toEqual(["Team Member A", "Team Member B"]);
    const missing = await buildPhotoSheet(await ctx(ids.sup), { month: "2026-11", employee: "NOPE1" });
    expect(!missing.ok && missing.status).toBe(404);
  });
});

describe("employee photos", () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(300).fill(3)]);
  it("HR saves, replaces and removes a photo; others can't", async () => {
    const hr = await ctx(ids.hr);
    expect((await savePhoto(await ctx(ids.sup), ids.empA, JPEG)).ok).toBe(false);
    expect((await savePhoto(hr, ids.empA, new Uint8Array([1, 2, 3, 4]))).ok).toBe(false);
    const saved = await savePhoto(hr, ids.empA, JPEG);
    expect(saved.ok && saved.data.photoUrl).toMatch(new RegExp(`^/people/photos/${ids.empA}\\?v=[0-9a-f]{10}$`));
    const emp = await prisma.employee.findUniqueOrThrow({ where: { id: ids.empA } });
    expect(emp.photoUrl).toBe(saved.ok ? saved.data.photoUrl : "");
    const read = await readPhoto(await ctx(ids.other), ids.empA);
    expect(read?.mimeType).toBe("image/jpeg");
    const sheet = await buildPhotoSheet(hr, { month: "2026-11", employee: ids.codeA });
    expect(sheet.ok && sheet.data.people[0].photoUrl).toBe(emp.photoUrl);
    expect((await removePhoto(hr, ids.empA)).ok).toBe(true);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: ids.empA } })).photoUrl).toBeNull();
    expect(await readPhoto(hr, ids.empA)).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "employee.photo" } } })).toBe(2);
  });
});
