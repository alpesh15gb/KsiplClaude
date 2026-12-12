// Demo data for the leave module. Owned by the leave module thread (see MODULES.md).
// Writes rows directly (the app's services import "server-only"); numbers follow the same
// engine functions the app uses, and dedupe keys match so the app never double-posts.
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ModuleSeed, SeedContext } from "./types";
import { DEFAULT_TYPES, STANDARD_RULES, standardRules, tracksBalance } from "../../src/lib/services/leave/engine/defaults";
import { holidayTemplate, TEMPLATE_YEARS } from "../../src/lib/services/leave/engine/holiday-templates";
import { computeDays } from "../../src/lib/services/leave/engine/days";
import { isWeeklyOff, normaliseWeekOff, type WeekOffRule } from "../../src/lib/services/leave/engine/weekoff";
import { scheduledCredits } from "../../src/lib/services/leave/engine/accrual";
import { aggregateLedger, type LedgerKind } from "../../src/lib/services/leave/engine/balance";
import { addDays, eachDay, endOfMonth, fmtDays, fmtRange, fromISO, toISO, type ISODate } from "../../src/lib/services/leave/engine/dates";
import type { Category, PolicyRules, Portion } from "../../src/lib/services/leave/engine/types";

const YEAR = 2026;
const TODAY: ISODate = "2026-12-10";

const STATE_NAMES: Record<string, string> = { MH: "Maharashtra", GJ: "Gujarat", KA: "Karnataka" };

function itemData(rules: PolicyRules, clubIds: string[]) {
  return {
    accrualMethod: rules.accrualMethod, accrualDays: rules.accrualDays, perDaysWorked: rules.perDaysWorked,
    minDaysWorkedBeforeAccrual: rules.minDaysWorkedBeforeAccrual, maxBalance: rules.maxBalance, carryForwardMax: rules.carryForwardMax,
    lapseAtYearEnd: rules.lapseAtYearEnd, encashOnExit: rules.encashOnExit, encashOnExitMax: rules.encashOnExitMax, encashYearly: rules.encashYearly,
    encashAboveDays: rules.encashAboveDays, encashMaxPerYear: rules.encashMaxPerYear, halfDayAllowed: rules.halfDayAllowed,
    minPerRequest: rules.minPerRequest, maxPerRequest: rules.maxPerRequest, maxRequestsPerMonth: rules.maxRequestsPerMonth,
    noticeDays: rules.noticeDays, noticeAppliesAboveDays: rules.noticeAppliesAboveDays, backdateDays: rules.backdateDays,
    postFactoDays: rules.postFactoDays, docRequiredAboveDays: rules.docRequiredAboveDays, docRequiredAlways: rules.docRequiredAlways,
    docGraceDays: rules.docGraceDays, reasonRequired: rules.reasonRequired, genders: rules.genders, employmentTypeIds: rules.employmentTypeIds,
    allowedInProbation: rules.allowedInProbation, branchIds: rules.branchIds, minServiceDays: rules.minServiceDays, sandwichRule: rules.sandwichRule,
    cannotClubWith: clubIds, advanceAllowedDays: rules.advanceAllowedDays, useUpcomingAccrual: rules.useUpcomingAccrual,
    proRataJoiners: rules.proRataJoiners, recoverOnExit: rules.recoverOnExit, longLeaveThresholdDays: rules.longLeaveThresholdDays,
    expiryDays: rules.expiryDays, optionalQuota: rules.optionalQuota, perEventDays: rules.perEventDays,
    oncePerEmployment: rules.oncePerEmployment, countsOffDays: rules.countsOffDays, hrApproves: rules.hrApproves,
  };
}

// Small deterministic "random" so every seed run gives the same numbers.
const pick = (s: string, min: number, max: number) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return min + (h % (max - min + 1));
};

async function wipe(prisma: PrismaClient) {
  const leaveAppr = await prisma.approvalRequest.findMany({ where: { module: "leave" }, select: { id: true } });
  if (leaveAppr.length) {
    await prisma.approvalStep.deleteMany({ where: { requestId: { in: leaveAppr.map((a) => a.id) } } });
    await prisma.approvalRequest.deleteMany({ where: { id: { in: leaveAppr.map((a) => a.id) } } });
  }
  await prisma.optionalHolidayChoice.deleteMany();
  await prisma.leaveRequestDay.deleteMany();
  await prisma.leaveRequest.updateMany({ data: { parentRequestId: null } });
  await prisma.leaveRequest.deleteMany();
  await prisma.leaveLedgerEntry.deleteMany();
  await prisma.leaveBalance.deleteMany();
  await prisma.leaveEncashment.deleteMany();
  await prisma.leaveYearEndRun.deleteMany();
  await prisma.compOffCredit.deleteMany();
  await prisma.holiday.deleteMany();
  await prisma.holidayCalendarBranch.deleteMany();
  await prisma.holidayCalendar.deleteMany();
  await prisma.leavePolicyAssignment.deleteMany();
  await prisma.leavePolicyItem.deleteMany();
  await prisma.leavePolicy.deleteMany();
  await prisma.leaveType.deleteMany();
  await prisma.leaveSetting.deleteMany();
}

async function seed(ctx: SeedContext) {
  const { prisma, tenantId: T } = ctx;
  const E = ctx.emp;
  const U = ctx.users;
  await prisma.leaveSetting.create({ data: { tenantId: T } });

  // ── Types and policies ──────────────────────────────────────────────────
  const typeId: Record<string, string> = {};
  const typeCat: Record<string, Category> = {};
  for (const t of DEFAULT_TYPES) {
    const row = await prisma.leaveType.create({ data: { tenantId: T, code: t.code, name: t.name, category: t.category, isPaid: t.isPaid, colour: t.colour, description: t.description, isSystem: true, sortOrder: t.sortOrder } });
    typeId[t.code] = row.id;
    typeCat[t.code] = t.category;
  }
  const empTypes = await prisma.employmentType.findMany({ where: { tenantId: T }, select: { id: true, code: true } });
  const etId = (code: string) => empTypes.find((e) => e.code === code)?.id;
  const siteTypeIds = ["CONT", "DW"].map(etId).filter(Boolean) as string[];

  const rulesBy: Record<string, Record<string, PolicyRules>> = { standard: {}, site: {} };
  const standard = await prisma.leavePolicy.create({ data: { tenantId: T, name: "Standard leave policy", status: "ACTIVE", validFrom: fromISO("2026-01-01") } });
  for (const t of DEFAULT_TYPES) {
    const rules = standardRules(t.code);
    rulesBy.standard[t.code] = rules;
    const club = (STANDARD_RULES[t.code]?.clubCodes ?? []).map((c) => typeId[c]).filter(Boolean);
    await prisma.leavePolicyItem.create({ data: { tenantId: T, policyId: standard.id, leaveTypeId: typeId[t.code], ...itemData(rules, club) } });
  }
  const site = await prisma.leavePolicy.create({ data: { tenantId: T, name: "Site & contract staff", status: "ACTIVE", validFrom: fromISO("2026-01-01") } });
  for (const code of ["CL", "SL", "EL", "CO", "LOP", "ML", "PTL", "BL"]) {
    const base = standardRules(code);
    const rules: PolicyRules = code === "CL" ? { ...base, accrualDays: 6 } : code === "SL" ? { ...base, accrualDays: 6, carryForwardMax: 12 } : base;
    rulesBy.site[code] = rules;
    const club = (STANDARD_RULES[code]?.clubCodes ?? []).filter((c) => c !== "OH").map((c) => typeId[c]).filter(Boolean);
    await prisma.leavePolicyItem.create({ data: { tenantId: T, policyId: site.id, leaveTypeId: typeId[code], ...itemData(rules, club) } });
  }
  await prisma.leavePolicyAssignment.create({ data: { tenantId: T, policyId: standard.id, priority: 100, label: "Everyone", validFrom: fromISO("2026-01-01") } });
  if (siteTypeIds.length) await prisma.leavePolicyAssignment.create({ data: { tenantId: T, policyId: site.id, priority: 10, label: "Contract and daily-wage staff", employmentTypeIds: siteTypeIds, validFrom: fromISO("2026-01-01") } });

  // ── Holiday calendars ───────────────────────────────────────────────────
  const branches = await prisma.branch.findMany({ where: { tenantId: T }, select: { id: true, code: true, stateCode: true } });
  const holidaysByState = new Map<string, Map<ISODate, string>>();
  const optionalByState = new Map<string, { id: string; date: ISODate; name: string }[]>();
  const makeCalendar = async (state: string, year: number, publish: boolean) => {
    const cal = await prisma.holidayCalendar.create({
      data: { tenantId: T, name: `${STATE_NAMES[state] ?? state} ${year}`, year, stateCode: state, status: publish ? "PUBLISHED" : "DRAFT", publishedAt: publish ? new Date("2026-01-02T04:30:00Z") : null },
    });
    const linked = branches.filter((b) => b.stateCode === state);
    if (linked.length) await prisma.holidayCalendarBranch.createMany({ data: linked.map((b) => ({ tenantId: T, calendarId: cal.id, branchId: b.id, validFrom: fromISO(`${year}-01-01`) })) });
    // Two company optional holidays late in the demo year, so "pick an optional holiday" can be tried.
    const extra = year === YEAR ? [{ date: `${year}-12-24`, name: "Christmas Eve", type: "OPTIONAL" as const, fixed: true }, { date: `${year}-12-31`, name: "New Year's Eve", type: "OPTIONAL" as const, fixed: true }] : [];
    const rows = [...holidayTemplate(state, year), ...extra];
    const confirm = !TEMPLATE_YEARS.includes(year);
    await prisma.holiday.createMany({
      data: rows.map((r) => ({ tenantId: T, calendarId: cal.id, date: fromISO(r.date), name: r.name, type: r.type, dateToConfirm: confirm && !r.fixed })),
      skipDuplicates: true,
    });
    if (publish) {
      const saved = await prisma.holiday.findMany({ where: { calendarId: cal.id } });
      holidaysByState.set(state, new Map(saved.filter((h) => h.type !== "OPTIONAL").map((h) => [toISO(h.date), h.name])));
      optionalByState.set(state, saved.filter((h) => h.type === "OPTIONAL").map((h) => ({ id: h.id, date: toISO(h.date), name: h.name })).sort((a, b) => a.date.localeCompare(b.date)));
    }
    return cal;
  };
  await makeCalendar("MH", YEAR, true);
  await makeCalendar("GJ", YEAR, true);
  await makeCalendar("KA", YEAR, true);
  await makeCalendar("MH", YEAR + 1, false);

  // ── Employees and their working days ────────────────────────────────────
  const emps = await prisma.employee.findMany({
    where: { tenantId: T, status: { in: ["ACTIVE", "ON_NOTICE"] } },
    select: { id: true, fullName: true, gender: true, dateOfJoining: true, probationStatus: true, reportingManagerId: true, employmentTypeId: true, branch: { select: { stateCode: true } } },
  });
  const plans = await prisma.employeeShiftPlan.findMany({ where: { tenantId: T }, include: { weeklyOffPattern: true } });
  const ruleOf = new Map<string, WeekOffRule>(plans.map((p) => [p.employeeId, normaliseWeekOff(p.weeklyOffPattern?.rule ?? { days: [0], saturdays: [2, 4] })]));
  const byId = new Map(emps.map((e) => [e.id, e]));
  const offFor = (empId: string) => {
    const e = byId.get(empId)!;
    const hol = holidaysByState.get(e.branch?.stateCode ?? "MH") ?? new Map<ISODate, string>();
    const rule = ruleOf.get(empId) ?? { days: [0], saturdays: [2, 4] };
    return (d: ISODate) => (hol.has(d) ? { kind: "HOLIDAY" as const, label: hol.get(d)! } : isWeeklyOff(d, rule) ? { kind: "WEEKLY_OFF" as const, label: "Weekly off" } : null);
  };
  const policyOf = (empId: string) => (siteTypeIds.includes(byId.get(empId)?.employmentTypeId ?? "") ? "site" : "standard");

  // ── Ledger: opening balances and accruals ──────────────────────────────
  const ledger: Prisma.LeaveLedgerEntryCreateManyInput[] = [];
  const L = (empId: string, code: string, entryType: LedgerKind, days: number, date: ISODate, sourceType: string, reason: string, dedupeKey?: string, sourceId?: string, year = YEAR) =>
    ledger.push({ tenantId: T, employeeId: empId, leaveTypeId: typeId[code], leaveYear: year, entryType, days, effectiveDate: fromISO(date), sourceType, sourceId: sourceId ?? null, reason, dedupeKey: dedupeKey ?? null });

  for (const e of emps) {
    const doj = e.dateOfJoining ? toISO(e.dateOfJoining) : "2020-01-01";
    const pol = rulesBy[policyOf(e.id)];
    for (const code of ["CL", "SL"]) {
      for (const c of scheduledCredits(pol[code], code, doj, YEAR, 1, TODAY)) L(e.id, code, "ACCRUAL", c.days, c.date, "ACCRUAL", c.note, `ACC:${e.id}:${c.key}`);
    }
    const confirmed = e.probationStatus !== "ON_PROBATION" && e.probationStatus !== "EXTENDED";
    if (doj < "2026-01-01") {
      L(e.id, "SL", "CARRY_FORWARD", pick(e.id + "SL", 2, 10), "2026-01-01", "YEAR_END", "Carried forward from 2025", `OPEN:${e.id}:SL:${YEAR}`);
      if (confirmed && doj < "2025-01-01") L(e.id, "EL", "CARRY_FORWARD", pick(e.id + "EL", 4, 18), "2026-01-01", "YEAR_END", "Carried forward from 2025", `OPEN:${e.id}:EL:${YEAR}`);
    }
    // Earned leave: about one day a month for staff past the 180-day threshold.
    if (confirmed && doj < "2025-06-01") {
      for (let m = 1; m <= 11; m++) {
        const me = endOfMonth(`${YEAR}-${String(m).padStart(2, "0")}-01`);
        L(e.id, "EL", "ACCRUAL", 1, me, "ACCRUAL", `Earned for days worked up to ${me}`, `ACC:${e.id}:EL:${YEAR}:${me}`);
      }
    }
  }

  // ── Requests ────────────────────────────────────────────────────────────
  type Step = { order: number; approver: string; status?: "WAITING" | "APPROVED" | "REJECTED" | "SKIPPED"; comment?: string; decidedAt?: Date };
  type ReqSpec = {
    emp: string; code: string; from: ISODate; to: ISODate; fromPortion?: Portion; toPortion?: Portion;
    status: "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "PARTIALLY_CANCELLED"; reason?: string; appliedOn: ISODate;
    steps?: Step[]; decidedOn?: ISODate; comment?: string; docDueDate?: ISODate; holidayId?: string; cancelDates?: ISODate[]; currentStep?: number;
  };
  const mgr = (k: string) => byId.get(E[k])?.reportingManagerId ?? null;
  const userOfEmp = async (empId: string) => (await prisma.user.findFirst({ where: { tenantId: T, employeeId: empId }, select: { id: true } }))?.id ?? U.priya ?? Object.values(U)[0];

  const make = async (s: ReqSpec) => {
    const empId = E[s.emp];
    if (!empId || !byId.has(empId)) return null;
    const rules = rulesBy[policyOf(empId)][s.code] ?? standardRules(s.code);
    const fp = s.fromPortion ?? "FULL";
    const tp = s.toPortion ?? (s.from === s.to ? fp : "FULL");
    const days = computeDays({ from: s.from, to: s.to, fromPortion: fp, toPortion: tp, off: offFor(empId), sandwich: rules.sandwichRule, countsOffDays: rules.countsOffDays });
    const created = new Date(`${s.appliedOn}T05:15:00Z`);
    const decided = s.decidedOn ? new Date(`${s.decidedOn}T07:40:00Z`) : null;
    const approvedish = s.status === "APPROVED" || s.status === "PARTIALLY_CANCELLED";
    const cancel = new Set(s.cancelDates ?? []);
    const req = await prisma.leaveRequest.create({
      data: {
        tenantId: T, employeeId: empId, leaveTypeId: typeId[s.code], fromDate: fromISO(s.from), toDate: fromISO(s.to), fromPortion: fp, toPortion: tp,
        days: days.total, status: s.status, reason: s.reason ?? null, appliedByUserId: await userOfEmp(empId), createdAt: created,
        decidedAt: decided, decisionComment: s.comment ?? null, docDueDate: s.docDueDate ? fromISO(s.docDueDate) : null, holidayId: s.holidayId ?? null,
        dayRows: {
          create: days.lines.map((l) => ({
            tenantId: T, employeeId: empId, leaveTypeId: typeId[s.code], date: fromISO(l.date), portion: l.portion, countedDays: l.countedDays,
            isOff: l.isOff, isSandwich: l.isSandwich, leaveYear: Number(l.date.slice(0, 4)),
            status: s.status === "REJECTED" || s.status === "WITHDRAWN" || cancel.has(l.date) ? "CANCELLED" : "ACTIVE",
            approved: approvedish,
          })),
        },
      },
    });
    const steps = s.steps ?? [{ order: 1, approver: byId.get(empId)!.reportingManagerId! }];
    const apprStatus = s.status === "PARTIALLY_CANCELLED" ? "APPROVED" : s.status;
    const appr = await prisma.approvalRequest.create({
      data: {
        tenantId: T, module: "leave", requestType: "LEAVE", entityType: "LeaveRequest", entityId: req.id, requesterEmployeeId: empId,
        status: apprStatus, currentStepOrder: s.currentStep ?? 1, createdAt: created, decidedAt: s.status === "PENDING" ? null : decided ?? created,
        summary: {
          title: `${DEFAULT_TYPES.find((t) => t.code === s.code)!.name} · ${fmtDays(days.total)}`,
          when: fmtRange(s.from, s.to, true) + (fp !== "FULL" ? " (half day)" : ""),
          where: s.code === "LOP" ? "Unpaid" : "No one else in the team is off",
          reason: s.reason ?? null, leaveType: s.code, days: days.total, from: s.from, to: s.to,
        },
      },
    });
    const defaultStep = s.status === "PENDING" ? "WAITING" : s.status === "REJECTED" ? "REJECTED" : s.status === "WITHDRAWN" ? "SKIPPED" : "APPROVED";
    await prisma.approvalStep.createMany({
      data: steps.filter((st) => st.approver).map((st) => {
        const status = st.status ?? defaultStep;
        return { tenantId: T, requestId: appr.id, order: st.order, approverEmployeeId: st.approver, status, decidedAt: status === "WAITING" ? null : st.decidedAt ?? decided ?? created, comment: st.comment ?? (status === "REJECTED" ? s.comment ?? null : null), source: "RULE" as const };
      }),
    });
    await prisma.leaveRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
    if (approvedish && tracksBalance(typeCat[s.code], rules)) {
      const charged = days.lines.reduce((a, l) => a + l.countedDays, 0);
      L(empId, s.code, "DEBIT", -charged, s.from, "LEAVE_REQUEST", s.reason ?? "Leave", `DEBIT:${req.id}:${YEAR}`, req.id);
      const back = days.lines.filter((l) => cancel.has(l.date)).reduce((a, l) => a + l.countedDays, 0);
      if (back) L(empId, s.code, "REVERSAL", back, [...cancel][0], "LEAVE_CANCEL", "Came back to work early", undefined, req.id);
    }
    return req;
  };

  const dated = (d: ISODate, n: number) => addDays(d, n);
  await make({ emp: "meera", code: "CL", from: "2026-12-17", to: "2026-12-18", status: "PENDING", reason: "Cousin's wedding in Nashik", appliedOn: "2026-12-09" });
  await make({ emp: "arjun", code: "SL", from: "2026-12-03", to: "2026-12-03", status: "APPROVED", reason: "Fever", appliedOn: "2026-12-03", decidedOn: "2026-12-03" });
  await make({ emp: "arjun", code: "CL", from: "2026-12-15", to: "2026-12-15", fromPortion: "FIRST_HALF", status: "PENDING", reason: "Bank work in the morning", appliedOn: "2026-12-10" });
  await make({ emp: "deepa", code: "EL", from: "2026-12-24", to: "2026-12-31", status: "APPROVED", reason: "Family trip to Kerala", appliedOn: "2026-11-20", decidedOn: "2026-11-21", steps: [{ order: 1, approver: E.ravi }, { order: 2, approver: E.anil }] });
  await make({ emp: "sneha", code: "SL", from: "2026-11-16", to: "2026-11-18", status: "APPROVED", reason: "Viral infection", appliedOn: "2026-11-16", decidedOn: "2026-11-16", docDueDate: "2026-11-21" });
  await make({ emp: "santosh", code: "CL", from: "2026-12-12", to: "2026-12-12", status: "PENDING", reason: "Parent-teacher meeting", appliedOn: dated(TODAY, -5) });
  await make({ emp: "lata", code: "LOP", from: "2026-11-12", to: "2026-11-13", status: "APPROVED", reason: "Out of town, balance used up", appliedOn: "2026-11-05", decidedOn: "2026-11-06" });
  await make({ emp: "imran", code: "CL", from: "2026-12-08", to: "2026-12-08", status: "REJECTED", reason: "Personal work", appliedOn: "2026-12-04", decidedOn: "2026-12-05", comment: "Concrete pour at Thane that day. Please pick another date." });
  await make({ emp: "vikas", code: "CL", from: "2026-12-21", to: "2026-12-21", status: "WITHDRAWN", reason: "Plans changed", appliedOn: "2026-12-07", decidedOn: "2026-12-08" });
  await make({ emp: "aditya", code: "EL", from: "2026-11-23", to: "2026-11-27", status: "PARTIALLY_CANCELLED", reason: "Rest after project handover", appliedOn: "2026-11-02", decidedOn: "2026-11-03", cancelDates: ["2026-11-27"], steps: [{ order: 1, approver: E.anil }] });
  await make({ emp: "ravi", code: "CL", from: "2026-12-14", to: "2026-12-14", status: "PENDING", reason: "Home repair work", appliedOn: "2026-12-10" });
  await make({
    emp: "farhan", code: "EL", from: "2026-12-28", to: "2027-01-01", status: "PENDING", reason: "Year-end holiday with family", appliedOn: "2026-12-08", currentStep: 2,
    steps: [{ order: 1, approver: E.sneha, status: "APPROVED", decidedAt: new Date("2026-12-09T06:00:00Z") }, { order: 2, approver: E.ravi }],
  });
  const komal = byId.get(E.komal);
  if (komal?.gender === "FEMALE") {
    await make({
      emp: "komal", code: "ML", from: "2027-01-04", to: "2027-07-04", status: "PENDING", reason: "Maternity leave, due date 18 Jan 2027", appliedOn: "2026-11-25", docDueDate: "2026-12-15",
      steps: [{ order: 1, approver: E.jignesh }, { order: 2, approver: E.priya }, { order: 2, approver: E.neha }],
    });
  }
  // Optional holiday pick in Gujarat
  const gjOpt = optionalByState.get("GJ") ?? [];
  const hiteshOff = E.hitesh && byId.has(E.hitesh) ? offFor(E.hitesh) : () => null;
  const oh = gjOpt.find((o) => o.date > TODAY && !hiteshOff(o.date)) ?? gjOpt.find((o) => !hiteshOff(o.date));
  if (oh && E.hitesh) {
    const r = await make({ emp: "hitesh", code: "OH", from: oh.date, to: oh.date, status: "APPROVED", reason: oh.name, appliedOn: "2026-10-01", decidedOn: "2026-10-01", holidayId: oh.id });
    if (r) await prisma.optionalHolidayChoice.create({ data: { tenantId: T, employeeId: E.hitesh, holidayId: oh.id, leaveRequestId: r.id } });
  }
  // Comp-off: two Sundays worked by Bhavesh, one used
  if (E.bhavesh) {
    for (const [i, d] of (["2026-11-22", "2026-11-29"] as ISODate[]).entries()) {
      const c = await prisma.compOffCredit.create({ data: { tenantId: T, employeeId: E.bhavesh, workedDate: fromISO(d), workedMinutes: 510, days: 1, usedDays: i === 0 ? 1 : 0, status: i === 0 ? "USED" : "CREDITED", expiresOn: fromISO(addDays(d, 60)), note: "Slab work on Sunday", decidedAt: new Date(`${d}T12:00:00Z`) } });
      L(E.bhavesh, "CO", "COMP_OFF_CREDIT", 1, d, "COMP_OFF", `Worked on ${d}`, `CO:${c.id}`, c.id);
    }
    await make({ emp: "bhavesh", code: "CO", from: "2026-12-07", to: "2026-12-07", status: "APPROVED", reason: "Comp-off for 22 Nov", appliedOn: "2026-12-02", decidedOn: "2026-12-02" });
  }
  // Pending comp-off claim waiting on Sunil
  if (E.mahesh && E.sunil) {
    const c = await prisma.compOffCredit.create({ data: { tenantId: T, employeeId: E.mahesh, workedDate: fromISO("2026-12-06"), workedMinutes: 540, days: 1, status: "PENDING", expiresOn: fromISO(addDays("2026-12-06", 60)), note: "Client inspection at Hinjewadi site on Sunday" } });
    const a = await prisma.approvalRequest.create({
      data: { tenantId: T, module: "leave", requestType: "COMP_OFF", entityType: "CompOffCredit", entityId: c.id, requesterEmployeeId: E.mahesh, createdAt: new Date("2026-12-07T04:00:00Z"), summary: { title: "Comp-off · 1 day", when: "Worked Sun, 6 Dec 2026", where: "9 hours at Hinjewadi site", reason: "Client inspection at Hinjewadi site on Sunday" } },
    });
    await prisma.approvalStep.create({ data: { tenantId: T, requestId: a.id, order: 1, approverEmployeeId: E.sunil, source: "RULE" } });
    await prisma.compOffCredit.update({ where: { id: c.id }, data: { approvalRequestId: a.id } });
  }

  await prisma.leaveLedgerEntry.createMany({ data: ledger, skipDuplicates: true });

  // ── Balance cache, same arithmetic as the app ──────────────────────────
  const all = await prisma.leaveLedgerEntry.findMany({ where: { tenantId: T }, select: { employeeId: true, leaveTypeId: true, leaveYear: true, entryType: true, days: true } });
  const pend = await prisma.leaveRequestDay.findMany({ where: { tenantId: T, status: "ACTIVE", approved: false, request: { status: "PENDING", kind: "APPLY" } }, select: { employeeId: true, leaveTypeId: true, leaveYear: true, countedDays: true } });
  const groups = new Map<string, { e: string; t: string; y: number; rows: { entryType: LedgerKind; days: number }[]; pending: number }>();
  const g = (e: string, t: string, y: number) => {
    const k = `${e}|${t}|${y}`;
    if (!groups.has(k)) groups.set(k, { e, t, y, rows: [], pending: 0 });
    return groups.get(k)!;
  };
  for (const r of all) g(r.employeeId, r.leaveTypeId, r.leaveYear).rows.push({ entryType: r.entryType as LedgerKind, days: Number(r.days) });
  const trackedIds = new Set(["CL", "SL", "EL", "CO"].map((c) => typeId[c]));
  for (const p of pend) if (trackedIds.has(p.leaveTypeId)) g(p.employeeId, p.leaveTypeId, p.leaveYear).pending += Number(p.countedDays);
  await prisma.leaveBalance.createMany({
    data: [...groups.values()].map((x) => {
      const b = aggregateLedger(x.rows, x.pending);
      return { tenantId: T, employeeId: x.e, leaveTypeId: x.t, leaveYear: x.y, ...b };
    }),
  });
  void eachDay;
}

export const leaveSeed: ModuleSeed = { key: "leave", wipe, seed };
