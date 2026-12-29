// QS demo data: the register a construction QS team keeps (work orders, RA bills,
// sub-contractor and supplier bills, measurements, programs, reports, meetings),
// with stage history for the monthly MIS, action points, weekly plans, and the
// QS team's timesheets turned into QS-mode lines that point at these items.
//
// The story:
//  - Deepa's commercial team (Arjun, Meera, Rohit) runs Hinjewadi Tower B for Kalpataru.
//    RA-07 has sat with the client's QS for 18 days (stuck), AquaSeal's third bill takes
//    them past their waterproofing work order (over-billed), the MEP work order waits
//    for approval, and the cement bill from UltraTech is overdue.
//  - Sneha's residential team (Farhan, Pooja, Vikas) runs Thane Residency for Puranik Homes.
//    FlowTech's plumbing bill has been in checking for 16 days and the steel
//    reconciliation is overdue.
//  - Last week Arjun's timesheet waits for Deepa, Meera's was rejected for one line,
//    the rest were approved. Everyone has a plan for this week.
// Runs after the tasks and payroll seeds, so salaries exist for cost.
import type { Prisma, PrismaClient, QsWorkKind } from "@prisma/client";
import type { ModuleSeed, SeedContext } from "./types";
import { addDaysKey, istAt, istDateKey, weekStartKey } from "../../src/lib/services/tasks/core";
import { QS_KIND_DEFS } from "../../src/shared/qs";

const L = (lakh: number) => BigInt(Math.round(lakh * 100_000 * 100));
const dbDate = (key: string) => new Date(`${key}T00:00:00Z`);

async function wipe(prisma: PrismaClient) {
  await prisma.qsAttachment.deleteMany();
  await prisma.qsActionPoint.deleteMany();
  await prisma.qsPlan.deleteMany();
  await prisma.qsItemEvent.deleteMany();
  await prisma.timesheetReview.deleteMany();
  await prisma.timesheetEntry.updateMany({ where: { qsItemId: { not: null } }, data: { qsItemId: null } });
  await prisma.qsItem.updateMany({ where: { workOrderId: { not: null } }, data: { workOrderId: null } });
  await prisma.qsItem.deleteMany();
}

type Def = {
  key: string;
  proj: "HJW" | "THN" | "BKC";
  kind: QsWorkKind;
  refNo?: string;
  title: string;
  party?: string;
  amount?: number; // lakh
  certified?: number; // lakh
  /** Stage path with days ago for each step, oldest first. */
  path: [string, number][];
  due?: number; // days from today (negative = past)
  owner: string;
  wo?: string;
  period?: string;
  meetingAt?: number; // days from today
  notes?: string;
};

async function seed(ctx: SeedContext) {
  const { prisma, tenantId: T, emp: E, users: U, dept, project } = ctx;
  const now = new Date();
  const today = istDateKey(now);
  const P = { HJW: project["HJW-TB"], THN: project["THN-RES"], BKC: project["BKC-OFF"] };
  if (!P.HJW || !P.THN) return;
  const userOf = (k: string) => U[k] ?? U.deepa ?? Object.values(U)[0];
  const managerOf = (k: string) => (["arjun", "meera", "rohit"].includes(k) ? "deepa" : ["farhan", "pooja", "vikas"].includes(k) ? "sneha" : "ravi");
  const day = (n: number) => addDaysKey(today, n);
  const at = (n: number, hhmm = "11:30") => {
    const d = istAt(day(-n), hhmm);
    return d > now ? new Date(now.getTime() - 60_000 * (n + 5)) : d;
  };

  // QS timesheets for the QS departments.
  for (const code of ["QS", "QS-COM", "QS-RES"]) {
    if (!dept[code]) continue;
    await prisma.timesheetPolicy.upsert({
      where: { tenantId_departmentId: { tenantId: T, departmentId: dept[code] } },
      create: { tenantId: T, departmentId: dept[code], mode: "QS", period: "WEEKLY", weekStartDay: 1, amberGapMinutes: 60, redOverMinutes: 15 },
      update: { mode: "QS" },
    });
  }

  const defs: Def[] = [
    // Hinjewadi Tower B (Kalpataru Developers)
    { key: "wo14", proj: "HJW", kind: "WORK_ORDER", refNo: "WO/HJW/014", title: "Civil and structure, Tower B", party: "Shreeji Constructions", amount: 420, path: [["DRAFTING", 160], ["FOR_APPROVAL", 150], ["ISSUED", 145]], owner: "deepa" },
    { key: "wo21", proj: "HJW", kind: "WORK_ORDER", refNo: "WO/HJW/021", title: "Waterproofing, basement and terrace", party: "AquaSeal Systems", amount: 38, path: [["DRAFTING", 120], ["FOR_APPROVAL", 112], ["ISSUED", 108]], owner: "meera" },
    { key: "wo27", proj: "HJW", kind: "WORK_ORDER", refNo: "WO/HJW/027", title: "MEP services, Tower B", party: "Voltline Engineers", amount: 186, path: [["DRAFTING", 30], ["FOR_APPROVAL", 19]], due: -4, owner: "arjun", notes: "Rate analysis done. Waiting for MD's approval of the revised rates." },
    { key: "ra05", proj: "HJW", kind: "RA_BILL", refNo: "RA-05", title: "Running bill 5, Tower B", party: "Kalpataru Developers", amount: 112, certified: 108.4, period: "Sep 2026", path: [["PREPARING", 95], ["SUBMITTED", 88], ["UNDER_CHECK", 84], ["CERTIFIED", 70], ["PAID", 52]], owner: "arjun" },
    { key: "ra06", proj: "HJW", kind: "RA_BILL", refNo: "RA-06", title: "Running bill 6, Tower B", party: "Kalpataru Developers", amount: 126.5, certified: 121.2, period: "Oct 2026", path: [["PREPARING", 62], ["SUBMITTED", 56], ["UNDER_CHECK", 50], ["CERTIFIED", 27]], due: 8, owner: "arjun", notes: "Payment due 30 days from certification." },
    { key: "ra07", proj: "HJW", kind: "RA_BILL", refNo: "RA-07", title: "Running bill 7, Tower B", party: "Kalpataru Developers", amount: 139.8, period: "Nov 2026", path: [["PREPARING", 32], ["SUBMITTED", 24], ["UNDER_CHECK", 18]], due: -3, owner: "arjun", notes: "Client QS questioned the slab 8 reinforcement quantities." },
    { key: "ra08", proj: "HJW", kind: "RA_BILL", refNo: "RA-08", title: "Running bill 8, Tower B", party: "Kalpataru Developers", amount: 118, period: "Dec 2026", path: [["PREPARING", 4]], due: 2, owner: "arjun" },
    { key: "sh11", proj: "HJW", kind: "SUB_BILL", refNo: "SC-RA-11", title: "Shreeji bill 11", party: "Shreeji Constructions", amount: 64, certified: 61.5, wo: "wo14", path: [["RECEIVED", 80], ["CHECKING", 78], ["CERTIFIED", 70], ["SENT_FOR_PAYMENT", 66], ["PAID", 55]], owner: "meera" },
    { key: "sh12", proj: "HJW", kind: "SUB_BILL", refNo: "SC-RA-12", title: "Shreeji bill 12", party: "Shreeji Constructions", amount: 71, certified: 68.2, wo: "wo14", path: [["RECEIVED", 45], ["CHECKING", 43], ["CERTIFIED", 35], ["SENT_FOR_PAYMENT", 31], ["PAID", 20]], owner: "meera" },
    { key: "sh13", proj: "HJW", kind: "SUB_BILL", refNo: "SC-RA-13", title: "Shreeji bill 13", party: "Shreeji Constructions", amount: 77.5, wo: "wo14", path: [["RECEIVED", 9], ["CHECKING", 6]], due: 4, owner: "meera" },
    { key: "aq1", proj: "HJW", kind: "SUB_BILL", refNo: "AQ-01", title: "AquaSeal bill 1, basement", party: "AquaSeal Systems", amount: 15, certified: 14.6, wo: "wo21", path: [["RECEIVED", 70], ["CHECKING", 68], ["CERTIFIED", 62], ["SENT_FOR_PAYMENT", 60], ["PAID", 48]], owner: "meera" },
    { key: "aq2", proj: "HJW", kind: "SUB_BILL", refNo: "AQ-02", title: "AquaSeal bill 2, podium", party: "AquaSeal Systems", amount: 14, certified: 13.8, wo: "wo21", path: [["RECEIVED", 30], ["CHECKING", 28], ["CERTIFIED", 22]], owner: "meera" },
    { key: "aq3", proj: "HJW", kind: "SUB_BILL", refNo: "AQ-03", title: "AquaSeal bill 3, terrace", party: "AquaSeal Systems", amount: 12, wo: "wo21", path: [["RECEIVED", 3]], due: 7, owner: "rohit", notes: "Takes total billing past the work order value. Check for extra items before certifying." },
    { key: "ut", proj: "HJW", kind: "SUPPLIER_BILL", refNo: "UTC/2611/448", title: "Cement, November supplies", party: "UltraTech Cement", amount: 18.4, path: [["RECEIVED", 12]], due: -5, owner: "rohit" },
    { key: "tmt", proj: "HJW", kind: "SUPPLIER_BILL", refNo: "JSW/88213", title: "TMT steel Fe500D, 42 MT", party: "JSW Steel", amount: 27.3, certified: 27.1, path: [["RECEIVED", 14], ["VERIFIED", 9]], due: 6, owner: "rohit" },
    { key: "mb9", proj: "HJW", kind: "MEASUREMENT", title: "Slab 9 shuttering and concrete", path: [["IN_PROGRESS", 3]], due: 3, owner: "rohit" },
    { key: "mb46", proj: "HJW", kind: "MEASUREMENT", title: "Blockwork, floors 4 to 6", path: [["IN_PROGRESS", 40], ["CHECKED", 36], ["RECORDED", 33]], owner: "rohit" },
    { key: "mb8", proj: "HJW", kind: "MEASUREMENT", title: "Slab 8 reinforcement re-measurement", path: [["IN_PROGRESS", 10], ["CHECKED", 6], ["RECORDED", 5]], owner: "meera" },
    { key: "prg", proj: "HJW", kind: "PROGRAM", refNo: "Rev 3", title: "Billing and cash-flow program", party: "Kalpataru Developers", period: "Rev 3", path: [["DRAFTING", 40], ["SUBMITTED", 34], ["APPROVED", 28]], owner: "deepa" },
    { key: "rpN", proj: "HJW", kind: "REPORT", title: "Monthly cost report, November", period: "Nov 2026", path: [["IN_PROGRESS", 32], ["SUBMITTED", 26]], owner: "deepa" },
    { key: "rpD", proj: "HJW", kind: "REPORT", title: "Monthly cost report, December", period: "Dec 2026", path: [["IN_PROGRESS", 3]], due: 3, owner: "arjun" },
    { key: "mt1", proj: "HJW", kind: "MEETING", title: "Weekly billing review with Kalpataru QS", party: "Kalpataru Developers", path: [["SCHEDULED", 6], ["HELD", 3]], meetingAt: -3, owner: "deepa", notes: "RA-07 slab 8 quantities discussed. Client QS will finish the check once the re-measurement is shared." },
    { key: "mt2", proj: "HJW", kind: "MEETING", title: "Reconciliation meeting with Shreeji", party: "Shreeji Constructions", path: [["SCHEDULED", 25], ["HELD", 22], ["CLOSED", 15]], meetingAt: -22, owner: "meera" },
    { key: "mt3", proj: "HJW", kind: "MEETING", title: "Monthly progress meeting, Tower B", party: "Kalpataru Developers", path: [["SCHEDULED", 2]], meetingAt: 4, owner: "deepa" },
    // Thane Residency Phase 2 (Puranik Homes)
    { key: "wo06", proj: "THN", kind: "WORK_ORDER", refNo: "WO/THN/006", title: "Civil works, Wing A and B", party: "Mahalaxmi Builders", amount: 280, path: [["DRAFTING", 100], ["FOR_APPROVAL", 95], ["ISSUED", 90]], owner: "sneha" },
    { key: "wo09", proj: "THN", kind: "WORK_ORDER", refNo: "WO/THN/009", title: "Plumbing and drainage", party: "FlowTech Plumbing", amount: 42, path: [["DRAFTING", 80], ["FOR_APPROVAL", 76], ["ISSUED", 72], ["AMENDED", 20]], owner: "farhan", notes: "Amended for extra drainage chambers." },
    { key: "tr03", proj: "THN", kind: "RA_BILL", refNo: "RA-03", title: "Running bill 3", party: "Puranik Homes", amount: 84, certified: 81.9, period: "Oct 2026", path: [["PREPARING", 60], ["SUBMITTED", 54], ["UNDER_CHECK", 50], ["CERTIFIED", 38], ["PAID", 21]], owner: "farhan" },
    { key: "tr04", proj: "THN", kind: "RA_BILL", refNo: "RA-04", title: "Running bill 4", party: "Puranik Homes", amount: 91.5, period: "Nov 2026", path: [["PREPARING", 20], ["SUBMITTED", 12]], due: 5, owner: "farhan" },
    { key: "tr05", proj: "THN", kind: "RA_BILL", refNo: "RA-05", title: "Running bill 5", party: "Puranik Homes", amount: 88, period: "Dec 2026", path: [["PREPARING", 2]], due: 6, owner: "farhan" },
    { key: "mx07", proj: "THN", kind: "SUB_BILL", refNo: "MB-RA-07", title: "Mahalaxmi bill 7", party: "Mahalaxmi Builders", amount: 48, certified: 46.7, wo: "wo06", path: [["RECEIVED", 18], ["CHECKING", 16], ["CERTIFIED", 10], ["SENT_FOR_PAYMENT", 7]], owner: "pooja" },
    { key: "ft02", proj: "THN", kind: "SUB_BILL", refNo: "FT-02", title: "FlowTech bill 2", party: "FlowTech Plumbing", amount: 11.2, wo: "wo09", path: [["RECEIVED", 18], ["CHECKING", 16]], due: -2, owner: "vikas" },
    { key: "kj", proj: "THN", kind: "SUPPLIER_BILL", refNo: "KJ/5521", title: "Vitrified tiles, Wing A", party: "Kajaria Ceramics", amount: 9.6, certified: 9.6, path: [["RECEIVED", 15], ["VERIFIED", 11], ["SENT_FOR_PAYMENT", 8]], owner: "vikas" },
    { key: "mbA", proj: "THN", kind: "MEASUREMENT", title: "Wing A podium slab", path: [["IN_PROGRESS", 7], ["CHECKED", 4]], due: 1, owner: "pooja" },
    { key: "rec", proj: "THN", kind: "REPORT", title: "Steel reconciliation, Wing A", period: "Nov 2026", path: [["IN_PROGRESS", 11]], due: -3, owner: "vikas" },
    { key: "mt4", proj: "THN", kind: "MEETING", title: "Billing review with Puranik Homes", party: "Puranik Homes", path: [["SCHEDULED", 8], ["HELD", 5]], meetingAt: -5, owner: "sneha", notes: "RA-04 submitted. Client wants a separate abstract for the extra drainage chambers." },
    // BKC Office Fit-out (on hold)
    { key: "wob", proj: "BKC", kind: "WORK_ORDER", refNo: "WO/BKC/002", title: "Interior fit-out, 6th floor", party: "Spacecraft Interiors", amount: 65, path: [["DRAFTING", 200], ["FOR_APPROVAL", 195], ["ISSUED", 190], ["CLOSED", 60]], owner: "sneha" },
    { key: "rpb", proj: "BKC", kind: "REPORT", title: "Final cost report and closure note", path: [["IN_PROGRESS", 70], ["SUBMITTED", 58]], owner: "sneha" },
  ].filter((d) => P[d.proj as keyof typeof P] && E[d.owner]) as Def[];

  const id: Record<string, string> = {};
  const item: Record<string, { id: string; projectId: string; kind: QsWorkKind; stage: string; owner: string; label: string }> = {};
  for (const d of defs) {
    const stage = d.path[d.path.length - 1][0];
    const doneStage = QS_KIND_DEFS[d.kind].stages.find((s) => s.key === stage)?.done;
    const createdAt = at(d.path[0][1], "10:15");
    const row = await prisma.qsItem.create({
      data: {
        tenantId: T, projectId: P[d.proj]!, kind: d.kind, refNo: d.refNo ?? null, title: d.title, party: d.party ?? null,
        amountPaise: d.amount != null ? L(d.amount) : null, certifiedPaise: d.certified != null ? L(d.certified) : null,
        stage, periodLabel: d.period ?? null, dueDate: d.due != null ? dbDate(day(d.due)) : null,
        meetingAt: d.meetingAt != null ? istAt(day(d.meetingAt), "15:00") : null,
        ownerEmployeeId: E[d.owner], notes: d.notes ?? null, closedAt: doneStage ? at(d.path[d.path.length - 1][1], "17:00") : null,
        stageSince: at(d.path[d.path.length - 1][1], "16:00"), workOrderId: d.wo ? id[d.wo] ?? null : null,
        createdById: userOf(d.owner), createdAt,
      },
    });
    id[d.key] = row.id;
    item[d.key] = { id: row.id, projectId: row.projectId, kind: d.kind, stage, owner: d.owner, label: d.refNo ? `${d.refNo} ${d.title}` : d.title };
    await prisma.qsItemEvent.createMany({
      data: d.path.map(([s, ago], i) => ({
        tenantId: T, itemId: row.id, fromStage: i === 0 ? null : d.path[i - 1][0], toStage: s,
        byEmployeeId: E[d.owner], byUserId: userOf(d.owner), at: at(ago, i === 0 ? "10:15" : "16:00"),
      })),
    });
  }

  // Meeting action points.
  const points: { m: string; text: string; owner: string; due: number; done?: number }[] = [
    { m: "mt1", text: "Share the slab 8 re-measurement with the client's QS", owner: "meera", due: -1, done: 1 },
    { m: "mt1", text: "Send revised RA-07 abstract with the corrected steel quantities", owner: "arjun", due: -1 },
    { m: "mt1", text: "Confirm the payment date for RA-06 with Kalpataru accounts", owner: "deepa", due: 3 },
    { m: "mt2", text: "Agree the recovery for excess cement issued to Shreeji", owner: "meera", due: -18, done: 17 },
    { m: "mt2", text: "Close the debit note for the scaffolding hire", owner: "meera", due: -16, done: 15 },
    { m: "mt4", text: "Prepare a separate abstract for the extra drainage chambers", owner: "farhan", due: -2 },
    { m: "mt4", text: "Get FlowTech's signature on the amended work order", owner: "vikas", due: 2 },
  ];
  const pointIds: Record<string, string> = {};
  for (const p of points) {
    if (!id[p.m] || !E[p.owner]) continue;
    const row = await prisma.qsActionPoint.create({
      data: {
        tenantId: T, itemId: id[p.m], text: p.text, ownerEmployeeId: E[p.owner], dueDate: dbDate(day(p.due)),
        doneAt: p.done != null ? at(p.done, "18:00") : null, doneByEmployeeId: p.done != null ? E[p.owner] : null,
        createdById: userOf(item[p.m].owner),
      },
    });
    pointIds[p.text] = row.id;
  }

  // Turn the QS team's timesheet lines into QS lines on these items.
  const teamKeys = ["deepa", "arjun", "meera", "rohit", "sneha", "farhan", "pooja", "vikas"].filter((k) => E[k]);
  const byEmp = new Map(teamKeys.map((k) => [E[k], k]));
  const mineFor = (k: string) => {
    const projKey = ["sneha", "farhan", "pooja", "vikas"].includes(k) ? "THN" : "HJW";
    const all = defs.filter((d) => d.proj === projKey);
    const work = all.filter((d) => d.kind !== "MEETING");
    const own = ["deepa", "sneha"].includes(k) ? work : work.filter((d) => d.owner === k);
    return { own: own.length ? own : work, meetings: all.filter((d) => d.kind === "MEETING") };
  };
  // This week's lines go to the items on that person's plan, so plan against actual reads true.
  const week = weekStartKey(today);
  const plan: [string, string, string | null, number][] = [
    ["arjun", "ra08", "SUBMITTED", 900], ["arjun", "ra07", "CERTIFIED", 240], ["arjun", "rpD", "SUBMITTED", 360], ["arjun", "wo27", "ISSUED", 120],
    ["meera", "sh13", "CERTIFIED", 600], ["meera", "aq2", "SENT_FOR_PAYMENT", 120], ["meera", "mb8", null, 180],
    ["rohit", "mb9", "RECORDED", 720], ["rohit", "ut", "VERIFIED", 180], ["rohit", "aq3", "CHECKING", 240],
    ["farhan", "tr05", "SUBMITTED", 840], ["farhan", "tr04", "UNDER_CHECK", 180],
    ["pooja", "mbA", "RECORDED", 480], ["pooja", "mx07", "PAID", 120],
    ["vikas", "rec", "SUBMITTED", 600], ["vikas", "ft02", "CERTIFIED", 360],
  ];
  const planned = (k: string) => plan.filter((p) => p[0] === k).map((p) => defs.find((d) => d.key === p[1])).filter((d): d is Def => !!d);
  const NOTES: Partial<Record<QsWorkKind, string[]>> = {
    RA_BILL: ["Prepared abstract and measurement sheets", "Answered client QS queries", "Updated quantities from latest MB"],
    SUB_BILL: ["Checked quantities against MB", "Applied recoveries and retention", "Cross-checked rates with the work order"],
    SUPPLIER_BILL: ["Matched bill with PO and GRN", "Checked rates and GST"],
    WORK_ORDER: ["Rate analysis and BOQ", "Revised scope and quantities"],
    MEASUREMENT: ["Joint measurement at site", "Recorded measurements in MB"],
    PROGRAM: ["Updated billing forecast"],
    REPORT: ["Compiled cost to date and variance"],
    MEETING: ["Attended and recorded minutes"],
  };
  const entries = await prisma.timesheetEntry.findMany({
    where: { tenantId: T, employeeId: { in: [...byEmp.keys()] } },
    orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
    select: { id: true, employeeId: true, workDate: true, activityTypeId: true, minutes: true, timesheetId: true },
  });
  const meetAct = await prisma.activityType.findFirst({ where: { tenantId: T, code: "MEET" }, select: { id: true } });
  let n = 0;
  const firstLine: Record<string, { id: string; workDate: Date; minutes: number; label: string; timesheetId: string }> = {};
  for (const e of entries) {
    const k = byEmp.get(e.employeeId)!;
    const { own, meetings } = mineFor(k);
    const isMeet = !!meetAct && e.activityTypeId === meetAct.id && meetings.length;
    const thisWeek = istDateKey(e.workDate) >= week && planned(k).length;
    const pool = thisWeek ? planned(k) : own;
    const d = isMeet ? meetings[n % meetings.length] : pool[n % pool.length];
    n++;
    const it = item[d.key];
    const notes = NOTES[d.kind] ?? ["Worked on it"];
    await prisma.timesheetEntry.update({
      where: { id: e.id },
      data: { qsKind: d.kind, qsItemId: it.id, projectId: it.projectId, note: `${notes[n % notes.length]}${d.refNo ? ` (${d.refNo})` : ""}` },
    });
    if (!firstLine[e.timesheetId]) firstLine[e.timesheetId] = { id: e.id, workDate: e.workDate, minutes: e.minutes, label: it.label, timesheetId: e.timesheetId };
  }
  // Meera closed the re-measurement point from her timesheet line.
  const closer = entries.find((e) => byEmp.get(e.employeeId) === "meera" && istDateKey(e.workDate) <= day(-1));
  const closedId = pointIds["Share the slab 8 re-measurement with the client's QS"];
  if (closer && closedId) await prisma.qsActionPoint.update({ where: { id: closedId }, data: { doneEntryId: closer.id } });

  // Review history for every submitted QS timesheet.
  const sheets = await prisma.timesheet.findMany({ where: { tenantId: T, employeeId: { in: [...byEmp.keys()] }, status: { not: "DRAFT" } } });
  for (const s of sheets) {
    const k = byEmp.get(s.employeeId)!;
    const by = managerOf(k);
    const submitted = s.submittedAt ?? s.updatedAt;
    await prisma.timesheetReview.create({ data: { tenantId: T, timesheetId: s.id, round: s.round, action: "SUBMITTED", totalMinutes: s.totalMinutes, byEmployeeId: s.employeeId, byUserId: userOf(k), at: submitted } });
    if (s.status === "SUBMITTED") continue;
    const decided = s.approvedAt ?? new Date(Math.min(now.getTime() - 60_000, submitted.getTime() + 20 * 3600_000));
    const line = firstLine[s.id];
    const rejected = s.status === "RETURNED";
    await prisma.timesheetReview.create({
      data: {
        tenantId: T, timesheetId: s.id, round: s.round, action: rejected ? "REJECTED" : "APPROVED",
        comment: rejected ? s.approverComment ?? "Add the site visit time and resubmit." : null, totalMinutes: s.totalMinutes,
        lines: rejected && line ? [{ entryId: line.id, workDate: istDateKey(line.workDate), minutes: line.minutes, label: line.label, comment: "Say which floors were measured, and split the site visit time." }] : [],
        byEmployeeId: E[by] ?? null, byUserId: userOf(by), at: decided,
      },
    });
  }

  // Weekly plans for this week.
  const rows: Prisma.QsPlanCreateManyInput[] = plan.filter(([k, key]) => E[k] && item[key]).map(([k, key, target, mins]) => ({
    tenantId: T, employeeId: E[k], weekStart: dbDate(week), projectId: item[key].projectId, kind: item[key].kind, itemId: item[key].id,
    targetStage: target, plannedMinutes: mins, createdById: userOf(k),
  }));
  if (E.vikas) rows.push({ tenantId: T, employeeId: E.vikas, weekStart: dbDate(week), projectId: P.THN!, kind: "OTHER", title: "Update the rate analysis library for plumbing items", plannedMinutes: 120, createdById: userOf("vikas") });
  await prisma.qsPlan.createMany({ data: rows });
}

export const qsSeed: ModuleSeed = { key: "qs", wipe, seed };
