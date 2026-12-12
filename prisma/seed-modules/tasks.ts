// Demo data for the tasks module. Owned by the tasks module thread (see MODULES.md).
//
// The story, relative to the moment the seed runs (IST):
//  - Deepa's commercial QS team is strong and on time; Sneha's residential QS
//    team is good with one reopened variation statement; Mahesh's Hinjewadi site
//    team is average; Imran's Thane site team has several overdue tasks and a
//    shuttering inspection blocked for more than a day.
//  - Two proposals wait for a supervisor, a multi-assign batch (RA bill no. 7
//    measurement) is half done, carried-forward tasks keep their original due.
//  - Daily site progress reports and a weekly safety walk come from recurring rules.
//  - QS and office staff have three weeks of timesheets: older weeks approved,
//    Arjun's last week waiting for Deepa, Meera's returned, this week in draft,
//    with device punches that make a few days amber or red.
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, TaskBlockedReason, TaskCancelReason, TaskPriority, TaskStatus } from "@prisma/client";
import type { ModuleSeed, SeedContext } from "./types";
import {
  addDaysKey,
  computeMetrics,
  formatMinutes,
  isWeekOff,
  istAt,
  istDateKey,
  istStartOfDay,
  summaryHeadline,
  weekStartKey,
  type MetricTask,
  type WeekOffRule,
} from "../../src/lib/services/tasks/core";

/** Tag on RawPunch rows this seed creates, so the wipe removes only those. */
const PUNCH_TAG = "seed-tasks-";

// Deterministic pseudo-random (mulberry32) so every seed tells the same story.
let rs = 0x5eed7a5c;
function rand() {
  rs |= 0;
  rs = (rs + 0x6d2b79f5) | 0;
  let t = Math.imul(rs ^ (rs >>> 15), 1 | rs);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const H = 3600_000;
const M = 60_000;
const round15 = (min: number) => Math.max(15, Math.round(min / 15) * 15);
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const dbDate = (key: string) => new Date(`${key}T00:00:00Z`);

type Person = {
  key: string;
  id: string;
  name: string;
  departmentId: string | null;
  managerId: string | null;
  biometricCode: string | null;
  site: boolean;
  weekOff: WeekOffRule;
  shiftStart: string;
  shiftEnd: string;
};

type Built = MetricTask & {
  id: string;
  title: string;
  assignee: string;
  assignedBy: string;
  teamManagerIdSnapshot: string | null;
  projectId: string | null;
  startedAt: Date | null;
  blockedAt: Date | null;
  estimatedMinutes: number | null;
  proposalStatus: string | null;
  origin: string;
};

type Spec = {
  who: string;
  by?: string;
  title: string;
  desc?: string;
  cat?: string;
  proj?: string | null;
  priority?: TaskPriority;
  /** Calendar days from today (moved to the assignee's nearest working day). */
  day: number;
  time?: string;
  lead?: number;
  status: TaskStatus;
  lateHours?: number;
  earlyHours?: number;
  carried?: number[];
  blocked?: { reason: TaskBlockedReason; note?: string; hoursAgo: number };
  cancel?: { reason: TaskCancelReason; note?: string; hoursAfterCreate?: number };
  checklist?: string[];
  checklistDone?: number;
  checklistRequired?: boolean;
  verify?: boolean;
  proof?: boolean;
  est?: number;
  origin?: "ASSIGNED" | "PERSONAL" | "PROPOSED" | "RECURRING";
  batchId?: string;
  templateId?: string | null;
  comments?: { by: string; text: string; kind?: "COMMENT" | "PROOF_NOTE" | "BLOCK_NOTE" | "REOPEN_NOTE"; hoursAfter?: number }[];
  reopen?: { reason: string; daysAgo: number };
  reassignedFrom?: string;
  reassignReason?: string;
  seen?: boolean;
  recurrence?: { ruleId: string; dateKey: string; dueTime: string };
  missed?: boolean;
};

const QS_TITLES = [
  "BOQ for Hinjewadi Tower B {lvl} floor slab",
  "Quantity take-off: {elem} for Tower B",
  "Rate analysis for {item}",
  "Check contractor bill against BOQ: {elem}",
  "Measurement sheet for {elem}",
  "Reconcile steel consumption for November",
  "Extra item rate justification: {item}",
  "Update cost report for {proj}",
  "Prepare variation statement VO-{n}",
  "Check reinforcement quantities: {elem}",
  "Cement consumption reconciliation for {proj}",
  "Compare tender rates for {item}",
];
const SITE_TITLES = [
  "Labour attendance reconciliation for week {wk}",
  "Cube test register update for {elem}",
  "Check shuttering for {elem}",
  "Pour card for {elem}",
  "Bar bending schedule check for {elem}",
  "Material reconciliation: cement and sand",
  "Inspect blockwork on floor {fl}",
  "Waterproofing inspection: terrace",
  "Snag list for flats {fl}01 to {fl}08",
  "Safety toolbox talk with subcontractor gang",
  "Record level readings for {elem}",
  "Check curing of {elem}",
];
const PLB_TITLES = [
  "Update look-ahead schedule for {proj}",
  "Prepare client RA bill no. {n}",
  "Escalation claim workings for Q3",
  "Update MSP schedule for Tower B",
  "Billing reconciliation with client QS",
  "Cash flow forecast for {proj}",
];
const HR_TITLES = ["Collect joining documents for Aisha Khan", "Update PF nominations for site staff", "Plan safety induction batch for new labour", "Background verification follow-up", "Prepare December attendance exceptions list"];
const ACC_TITLES = ["Vendor payment run for subcontractors", "GST reconciliation for November", "TDS challan for November", "Bank reconciliation for SICPL current account", "Book site petty cash vouchers"];
const PRC_TITLES = ["Get 3 quotes for TMT steel Fe500D", "PO for ready-mix concrete M30", "Follow up cement delivery for {proj}", "Compare quotes for shuttering plywood", "Vendor registration: new electrical contractor"];
const CIV_TITLES = ["Excavation measurement for plot 14", "Plinth beam reinforcement check", "Brickwork progress measurement", "Check PCC levels for footing F{n}"];
const LEVELS = ["5th", "6th", "7th", "8th", "9th", "podium"];
const ELEMS = ["podium slab", "raft foundation", "lift core walls", "staircase S2", "columns C1 to C12", "7th floor beams", "terrace parapet", "retaining wall Wing C", "slab S5", "plinth beams"];
const ITEMS = ["M25 concrete", "M30 concrete", "AAC blockwork", "gypsum plaster", "vitrified tiling", "MS railing", "waterproofing membrane"];
const PROJ_NAMES = ["Hinjewadi Tower B", "Thane Residency Phase 2"];

function fill(t: string) {
  const fl = String(between(3, 9));
  return t
    .replaceAll("{fl}", fl)
    .replace("{lvl}", pick(LEVELS))
    .replace("{elem}", pick(ELEMS))
    .replace("{item}", pick(ITEMS))
    .replace("{proj}", pick(PROJ_NAMES))
    .replace("{n}", String(between(6, 14)))
    .replace("{wk}", String(between(46, 49)));
}

async function wipe(prisma: PrismaClient) {
  await prisma.timesheetEntry.deleteMany();
  await prisma.timesheet.deleteMany();
  await prisma.taskAttachment.deleteMany();
  await prisma.taskComment.deleteMany();
  await prisma.taskChecklistItem.deleteMany();
  await prisma.taskStatusHistory.deleteMany();
  await prisma.workNotification.deleteMany();
  await prisma.taskSummarySnapshot.deleteMany();
  await prisma.task.deleteMany();
  await prisma.recurrenceRule.deleteMany();
  await prisma.taskTemplate.deleteMany();
  await prisma.taskCategory.deleteMany();
  await prisma.taskSettings.deleteMany();
  await prisma.timesheetPolicy.deleteMany();
  await prisma.activityType.deleteMany();
  const reqs = await prisma.approvalRequest.findMany({ where: { module: "tasks" }, select: { id: true } });
  if (reqs.length) {
    await prisma.approvalStep.deleteMany({ where: { requestId: { in: reqs.map((r) => r.id) } } });
    await prisma.approvalRequest.deleteMany({ where: { id: { in: reqs.map((r) => r.id) } } });
  }
  await prisma.rawPunch.deleteMany({ where: { dedupeKey: { startsWith: PUNCH_TAG } } });
}

async function seed(ctx: SeedContext) {
  rs = 0x5eed7a5c;
  const { prisma, tenantId: T } = ctx;
  const now = new Date();
  const today = istDateKey(now);
  const E = ctx.emp;
  const U = ctx.users;
  const P = ctx.project;

  // ── People, shifts, week offs ──
  const keyById = new Map(Object.entries(E).map(([k, v]) => [v, k]));
  const [emps, plans] = await Promise.all([
    prisma.employee.findMany({ where: { tenantId: T, id: { in: Object.values(E) } }, select: { id: true, fullName: true, preferredName: true, departmentId: true, reportingManagerId: true, biometricCode: true } }),
    prisma.employeeShiftPlan.findMany({ where: { tenantId: T, employeeId: { in: Object.values(E) } }, select: { employeeId: true, shift: { select: { startTime: true, endTime: true } }, weeklyOffPattern: { select: { rule: true } } } }),
  ]);
  const planOf = new Map(plans.map((p) => [p.employeeId, p]));
  const people = new Map<string, Person>();
  for (const e of emps) {
    const key = keyById.get(e.id)!;
    const plan = planOf.get(e.id);
    const end = plan?.shift?.endTime ?? "18:30";
    people.set(key, {
      key,
      id: e.id,
      name: e.preferredName ?? e.fullName,
      departmentId: e.departmentId,
      managerId: e.reportingManagerId,
      biometricCode: e.biometricCode,
      site: end === "17:00",
      weekOff: (plan?.weeklyOffPattern?.rule as WeekOffRule | null) ?? { days: [0], saturdays: [2, 4] },
      shiftStart: plan?.shift?.startTime ?? "09:30",
      shiftEnd: end,
    });
  }
  const person = (k: string) => {
    const p = people.get(k);
    if (!p) throw new Error(`tasks seed: unknown person ${k}`);
    return p;
  };
  const managerKey = (k: string) => keyById.get(person(k).managerId ?? "") ?? k;
  /** Nearest working day for the person, moving back (past) or forward (future). */
  const workKey = (p: Person, key: string, dir: 1 | -1) => {
    let k = key;
    for (let i = 0; i < 10 && isWeekOff(k, p.weekOff); i++) k = addDaysKey(k, dir);
    return k;
  };
  const clampPast = (d: Date, minusMin = 5) => (d.getTime() > now.getTime() - minusMin * M ? new Date(now.getTime() - minusMin * M) : d);

  // ── Masters: settings, policy, categories, activities ──
  await prisma.taskSettings.createMany({
    data: [
      { tenantId: T, verificationMode: "OPTIONAL", defaultDueTime: "18:30", eodSummaryTime: "19:00", mdDailyDigestTime: "08:30", mdWeeklyDigestDay: 1 },
      { tenantId: T, departmentId: ctx.dept.EXE, verificationMode: "OPTIONAL", projectRequired: true, proofCameraOnly: true, defaultDueTime: "17:00", eodSummaryTime: "18:00" },
    ],
  });
  await prisma.timesheetPolicy.createMany({
    data: [
      { tenantId: T, mode: "TASK", period: "WEEKLY", weekStartDay: 1, amberGapMinutes: 60, redOverMinutes: 15 },
      { tenantId: T, departmentId: ctx.dept.PLB, mode: "TASK", period: "WEEKLY", weekStartDay: 1, billableEnabled: true },
    ],
  });
  const catDefs: [string, string, string?, boolean?][] = [
    ["Quantity take-off", "#0B6E73", "QS"],
    ["BOQ", "#1D4ED8", "QS"],
    ["Rate analysis", "#7C3AED", "QS"],
    ["Measurement", "#0891B2", "QS"],
    ["Site inspection", "#E9A23B", "EXE", true],
    ["Daily report", "#CA8A04", "EXE", true],
    ["Billing", "#16A34A", "PLB"],
    ["Safety", "#DC2626", "EXE", true],
    ["Documentation", "#4B5563"],
    ["Procurement", "#9333EA", "PRC"],
    ["HR & admin", "#DB2777", "HRA"],
    ["Accounts", "#0F766E", "ACC"],
  ];
  await prisma.taskCategory.createMany({ data: catDefs.map(([name, colour, d, proof]) => ({ tenantId: T, name, colour, departmentId: d ? ctx.dept[d] : null, defaultProofRequired: !!proof })) });
  const cat = Object.fromEntries((await prisma.taskCategory.findMany({ where: { tenantId: T }, select: { id: true, name: true } })).map((c) => [c.name, c.id]));
  const actDefs: [string, string, boolean, string?][] = [
    ["QS", "QS work", true, "QS"],
    ["SITE", "Site visit", true],
    ["MEET", "Meetings", false],
    ["DOC", "Documentation", true],
    ["TRVL", "Travel", false],
    ["TRN", "Training", false],
    ["BILL", "Billing and planning", true, "PLB"],
    ["ADMIN", "Office admin", false],
  ];
  await prisma.activityType.createMany({ data: actDefs.map(([code, name, billable, d]) => ({ tenantId: T, code, name, billable, departmentId: d ? ctx.dept[d] : null })) });
  const act = Object.fromEntries((await prisma.activityType.findMany({ where: { tenantId: T }, select: { id: true, code: true } })).map((a) => [a.code, a.id]));

  // ── Templates ──
  const DSR_CHECK = ["Manpower count by trade", "Work done today with photos", "Material received", "Issues and hold-ups"];
  const RA_CHECK = ["Collect contractor measurement sheets", "Check against approved drawings", "Cross-check with BOQ quantities", "List deviations and extra items", "Sign off and send to billing"];
  const SAFETY_CHECK = ["PPE compliance", "Scaffolding and edge protection", "Housekeeping and access", "Electrical panels and DBs", "Fire extinguishers"];
  const tpl = {
    dsr: randomUUID(),
    ra: randomUUID(),
    safety: randomUUID(),
    cube: randomUUID(),
    bill: randomUUID(),
    boqReview: randomUUID(),
  };
  await prisma.taskTemplate.createMany({
    data: [
      { id: tpl.dsr, tenantId: T, name: "Daily site progress report", scope: "COMPANY", title: "Daily site progress report", description: "Manpower, work done, material received and hold-ups for today, with photos.", categoryId: cat["Daily report"], dueRule: { dayOffset: 0, shiftEnd: true }, estimatedMinutes: 30, checklist: DSR_CHECK, proofRequired: true, useCount: 64 },
      { id: tpl.ra, tenantId: T, name: "RA bill measurement check", scope: "DEPARTMENT", departmentId: ctx.dept.QS, title: "Measurement check for RA bill", categoryId: cat.Measurement, priority: "HIGH", dueRule: { dayOffset: 2, time: "18:30" }, estimatedMinutes: 240, checklist: RA_CHECK, verificationRequired: true, useCount: 9 },
      { id: tpl.safety, tenantId: T, name: "Weekly safety walk", scope: "COMPANY", title: "Weekly safety walk", description: "Walk the whole site with the safety steward and record observations.", categoryId: cat.Safety, dueRule: { dayOffset: 0, time: "12:00" }, estimatedMinutes: 90, checklist: SAFETY_CHECK, proofRequired: true, useCount: 6 },
      { id: tpl.cube, tenantId: T, name: "Cube test register update", scope: "DEPARTMENT", departmentId: ctx.dept.EXE, title: "Cube test register update", categoryId: cat["Site inspection"], dueRule: { dayOffset: 1, shiftEnd: true }, estimatedMinutes: 45, checklist: ["Enter 7-day results", "Enter 28-day results", "Flag failed cubes to QA"], useCount: 4 },
      { id: tpl.bill, tenantId: T, name: "Client RA bill preparation", scope: "DEPARTMENT", departmentId: ctx.dept.PLB, title: "Prepare client RA bill", categoryId: cat.Billing, priority: "HIGH", dueRule: { dayOffset: 3, time: "18:30" }, estimatedMinutes: 480, checklist: ["Collect certified measurements", "Apply rates and escalation", "Deduct advances and retention", "Get Aditya's sign-off"], useCount: 3 },
      { id: tpl.boqReview, tenantId: T, name: "BOQ review before issue", scope: "PERSONAL", ownerEmployeeId: E.deepa, title: "BOQ review before issue", categoryId: cat.BOQ, dueRule: { dayOffset: 1, time: "18:30" }, estimatedMinutes: 120, checklist: ["Units and quantities", "Item descriptions match specs", "Rates filled for every item"], verificationRequired: true, useCount: 5 },
    ],
  });

  // ── Task builder (mirrors the fields createTasks sets) ──
  const taskRows: Prisma.TaskCreateManyInput[] = [];
  const checkRows: Prisma.TaskChecklistItemCreateManyInput[] = [];
  const histRows: Prisma.TaskStatusHistoryCreateManyInput[] = [];
  const commentRows: Prisma.TaskCommentCreateManyInput[] = [];
  const built: Built[] = [];

  function add(s: Spec): string {
    const p = person(s.who);
    const origin = s.origin ?? "ASSIGNED";
    const personal = origin === "PERSONAL" || origin === "PROPOSED";
    const byKey = personal ? s.who : (s.by ?? managerKey(s.who));
    const by = person(byKey);
    const id = randomUUID();
    const time = s.recurrence?.dueTime ?? s.time ?? p.shiftEnd;
    const dueKey = s.recurrence?.dateKey ?? workKey(p, addDaysKey(today, s.day), s.day < 0 ? -1 : 1);
    const originalDue = istAt(dueKey, time);
    const lead = s.recurrence ? 0 : (s.lead ?? between(1, 2));
    let createdAt = s.recurrence ? istAt(dueKey, "00:05") : istAt(workKey(p, addDaysKey(dueKey, -lead), -1), `09:${String(between(35, 55))}`);
    if (createdAt.getTime() > now.getTime() - 20 * M) createdAt = new Date(now.getTime() - between(30, 120) * M);
    if (createdAt.getTime() >= originalDue.getTime()) createdAt = new Date(originalDue.getTime() - between(3, 6) * H);

    let status: TaskStatus = s.status;
    // Current due after carry forwards.
    let dueAt = originalDue;
    const carryEvents: { at: Date; from: Date; to: Date }[] = [];
    for (const off of s.carried ?? []) {
      const nk = workKey(p, addDaysKey(today, off), off < 0 ? -1 : 1);
      const next = istAt(nk, time);
      carryEvents.push({ at: clampPast(new Date(dueAt.getTime() + 50 * M)), from: dueAt, to: next });
      dueAt = next;
    }

    let startedAt: Date | null = null;
    let doneAt: Date | null = null;
    let verifiedAt: Date | null = null;
    let blockedAt: Date | null = null;
    const isDoneLike = status === "DONE" || status === "VERIFIED";
    if (isDoneLike) {
      if (s.lateHours) doneAt = new Date(originalDue.getTime() + s.lateHours * H);
      else doneAt = new Date(originalDue.getTime() - (s.earlyHours ?? between(1, 5) * 0.5) * H);
      if (s.lateHours && doneAt.getTime() > now.getTime() - 5 * M && now.getTime() - originalDue.getTime() > H) {
        // Late, but "late" can't be in the future: finished a little while ago.
        const since = now.getTime() - originalDue.getTime();
        doneAt = new Date(originalDue.getTime() + Math.max(30 * M, Math.min(s.lateHours * H, since * 0.4)));
      }
      if (doneAt.getTime() > now.getTime() - 5 * M) {
        // Would be in the future: the work isn't finished yet.
        status = now.getTime() - createdAt.getTime() > 2 * H ? "IN_PROGRESS" : "TODO";
        doneAt = null;
      }
    }
    if (status !== "TODO" && status !== "CANCELLED") {
      const ref = doneAt ?? now;
      startedAt = new Date(Math.max(createdAt.getTime() + 20 * M, ref.getTime() - between(2, 6) * H));
      if (startedAt.getTime() > ref.getTime()) startedAt = new Date(ref.getTime() - 10 * M);
      if (startedAt.getTime() <= createdAt.getTime()) createdAt = new Date(startedAt.getTime() - 30 * M);
    }
    if (status === "VERIFIED" && doneAt) {
      verifiedAt = clampPast(new Date(doneAt.getTime() + between(1, 4) * H), 2);
    }
    if (status === "BLOCKED") {
      blockedAt = new Date(now.getTime() - (s.blocked?.hoursAgo ?? 3) * H);
      if (startedAt && startedAt.getTime() > blockedAt.getTime()) startedAt = new Date(blockedAt.getTime() - 2 * H);
      if (createdAt.getTime() > (startedAt ?? blockedAt).getTime()) createdAt = new Date((startedAt ?? blockedAt).getTime() - 2 * H);
    }
    let cancelledAt: Date | null = null;
    if (status === "CANCELLED") cancelledAt = s.missed ? istAt(addDaysKey(dueKey, 1), "00:05") : clampPast(new Date(createdAt.getTime() + (s.cancel?.hoursAfterCreate ?? 6) * H));
    if (cancelledAt && cancelledAt.getTime() > now.getTime()) cancelledAt = clampPast(cancelledAt);

    const seenAt = personal ? createdAt : s.seen === false && status === "TODO" ? null : clampPast(new Date(createdAt.getTime() + between(10, 90) * M), 1);
    const verifier = personal ? null : by.id;
    const checklist = s.checklist ?? [];
    const doneCount = isDoneLike && status !== "IN_PROGRESS" && status !== "TODO" ? checklist.length : Math.min(s.checklistDone ?? 0, checklist.length);
    const reassignedFrom = s.reassignedFrom ? person(s.reassignedFrom) : null;

    taskRows.push({
      id,
      tenantId: T,
      title: s.title,
      description: s.desc ?? null,
      origin,
      assigneeEmployeeId: p.id,
      assignedByEmployeeId: by.id,
      verifierEmployeeId: verifier,
      teamManagerIdSnapshot: p.managerId,
      departmentIdSnapshot: p.departmentId,
      projectId: s.proj === undefined ? null : s.proj,
      categoryId: s.cat ? cat[s.cat] : null,
      priority: s.priority ?? "NORMAL",
      dueAt,
      originalDueAt: originalDue,
      estimatedMinutes: s.est ?? null,
      status,
      blockedReason: status === "BLOCKED" ? (s.blocked?.reason ?? "NEED_HELP") : null,
      blockedNote: status === "BLOCKED" ? (s.blocked?.note ?? null) : null,
      blockedAt,
      cancelReason: status === "CANCELLED" ? (s.missed ? "MISSED" : (s.cancel?.reason ?? "NOT_NEEDED")) : null,
      cancelNote: status === "CANCELLED" ? (s.cancel?.note ?? null) : null,
      statusBeforeCancel: status === "CANCELLED" ? "TODO" : null,
      proofRequired: !!s.proof,
      checklistRequired: !!s.checklistRequired && checklist.length > 0,
      verificationRequired: !!s.verify && !personal,
      proposalStatus: origin === "PROPOSED" ? "PENDING" : null,
      isPrivate: origin === "PERSONAL",
      batchId: s.batchId ?? null,
      templateId: s.templateId ?? null,
      recurrenceRuleId: s.recurrence?.ruleId ?? null,
      occurrenceDate: s.recurrence ? dbDate(s.recurrence.dateKey) : null,
      carryForwardCount: carryEvents.length,
      reopenCount: s.reopen ? 1 : 0,
      seenAt,
      startedAt,
      doneAt,
      verifiedAt,
      verifiedById: verifiedAt ? by.id : null,
      cancelledAt,
      cancelledById: status === "CANCELLED" && !s.missed ? by.id : null,
      createdAt,
    });
    checklist.forEach((text, i) => {
      const done = i < doneCount;
      checkRows.push({ id: randomUUID(), taskId: id, position: i, text, isDone: done, doneAt: done ? (doneAt ?? clampPast(new Date((startedAt ?? createdAt).getTime() + (i + 1) * 40 * M))) : null, doneById: done ? p.id : null });
    });

    // History timeline.
    const h = (at: Date, event: Prisma.TaskStatusHistoryCreateManyInput["event"], d: Partial<Prisma.TaskStatusHistoryCreateManyInput> = {}) =>
      histRows.push({ id: randomUUID(), tenantId: T, taskId: id, event, at, ...d });
    const firstAssignee = reassignedFrom ?? p;
    h(createdAt, "CREATED", { toStatus: "TODO", toAssigneeId: firstAssignee.id, toDueAt: originalDue, actorEmployeeId: s.recurrence ? null : by.id, reason: s.recurrence ? "Recurring" : null });
    if (reassignedFrom) {
      h(new Date(createdAt.getTime() + 2 * H > now.getTime() ? now.getTime() - 15 * M : createdAt.getTime() + 2 * H), "REASSIGNED", { fromStatus: "TODO", toStatus: "TODO", fromAssigneeId: reassignedFrom.id, toAssigneeId: p.id, reason: s.reassignReason ?? "On leave", actorEmployeeId: by.id });
    }
    for (const c of carryEvents) h(c.at, "CARRIED_FORWARD", { fromDueAt: c.from, toDueAt: c.to, actorEmployeeId: by.id });
    if (startedAt) h(startedAt, "STATUS_CHANGED", { fromStatus: "TODO", toStatus: "IN_PROGRESS", actorEmployeeId: p.id });
    if (s.reopen) {
      const firstDone = new Date(now.getTime() - (s.reopen.daysAgo + 1) * 24 * H);
      const reopenAt = new Date(now.getTime() - s.reopen.daysAgo * 24 * H);
      h(firstDone, "STATUS_CHANGED", { fromStatus: "IN_PROGRESS", toStatus: "DONE", actorEmployeeId: p.id });
      h(reopenAt, "REOPENED", { fromStatus: "DONE", toStatus: "TODO", reason: s.reopen.reason, actorEmployeeId: by.id });
      commentRows.push({ id: randomUUID(), tenantId: T, taskId: id, authorEmployeeId: by.id, kind: "REOPEN_NOTE", body: `Reopened: ${s.reopen.reason}`, createdAt: reopenAt });
      if (status === "IN_PROGRESS") h(new Date(reopenAt.getTime() + 3 * H), "STATUS_CHANGED", { fromStatus: "TODO", toStatus: "IN_PROGRESS", actorEmployeeId: p.id });
    }
    if (blockedAt) {
      const reason = { WAITING_MATERIAL: "Waiting for material", WAITING_DRAWING: "Waiting for drawing or approval", WAITING_CLIENT: "Waiting for client", SITE_NOT_ACCESSIBLE: "Site not accessible", NEED_HELP: "Need help", OTHER: "Other" }[s.blocked?.reason ?? "NEED_HELP"];
      h(blockedAt, "STATUS_CHANGED", { fromStatus: "IN_PROGRESS", toStatus: "BLOCKED", reason: reason + (s.blocked?.note ? `: ${s.blocked.note}` : ""), actorEmployeeId: p.id });
      if (s.blocked?.note) commentRows.push({ id: randomUUID(), tenantId: T, taskId: id, authorEmployeeId: p.id, kind: "BLOCK_NOTE", body: s.blocked.note, createdAt: blockedAt });
    }
    if (doneAt) h(doneAt, "STATUS_CHANGED", { fromStatus: "IN_PROGRESS", toStatus: "DONE", actorEmployeeId: p.id });
    if (verifiedAt) h(verifiedAt, "VERIFIED", { fromStatus: "DONE", toStatus: "VERIFIED", actorEmployeeId: by.id });
    if (cancelledAt) h(cancelledAt, "CANCELLED", { fromStatus: "TODO", toStatus: "CANCELLED", reason: s.missed ? "Missed: the next occurrence was created" : (s.cancel?.note ?? "No longer needed"), actorEmployeeId: s.missed ? null : by.id });
    for (const c of s.comments ?? []) {
      const at = clampPast(new Date(createdAt.getTime() + (c.hoursAfter ?? 1) * H), 3);
      commentRows.push({ id: randomUUID(), tenantId: T, taskId: id, authorEmployeeId: person(c.by).id, kind: c.kind ?? "COMMENT", body: c.text, createdAt: at });
    }

    built.push({
      id,
      title: s.title,
      assignee: p.id,
      assignedBy: by.id,
      status: status as Built["status"],
      dueAt,
      originalDueAt: originalDue,
      doneAt,
      startedAt,
      blockedAt,
      isPrivate: origin === "PERSONAL",
      cancelReason: status === "CANCELLED" ? (s.missed ? "MISSED" : (s.cancel?.reason ?? "NOT_NEEDED")) : null,
      teamManagerIdSnapshot: p.managerId,
      projectId: s.proj ?? null,
      estimatedMinutes: s.est ?? null,
      proposalStatus: origin === "PROPOSED" ? "PENDING" : null,
      origin,
      verifiedAt,
      verificationRequired: !!s.verify && !personal,
    });
    return id;
  }

  // ── Hand-written story tasks ──
  const HJW = P["HJW-TB"] ?? null;
  const THN = P["THN-RES"] ?? null;
  const BKC = P["BKC-OFF"] ?? null;

  // Deepa's team (commercial QS): strong and on time.
  add({ who: "arjun", title: "BOQ for Hinjewadi Tower B 7th floor slab", cat: "BOQ", proj: HJW, day: -2, status: "VERIFIED", verify: true, est: 360, checklist: ["Slab quantities", "Beam quantities", "Reinforcement summary", "Shuttering area"], comments: [{ by: "deepa", text: "Use the revised R3 drawings for the cantilever portion.", hoursAfter: 1 }, { by: "arjun", text: "Done. Shuttering area added as a separate sheet.", kind: "PROOF_NOTE", hoursAfter: 30 }] });
  add({ who: "meera", title: "Rate analysis for M25 concrete", desc: "Use November cement and aggregate rates from procurement. Include pumping.", cat: "Rate analysis", proj: HJW, day: 1, status: "IN_PROGRESS", priority: "HIGH", est: 240, checklist: ["Material rates (cement, sand, aggregate)", "Labour constants", "Plant and pumping", "Overheads and profit"], checklistDone: 2, checklistRequired: true, verify: true });
  add({ who: "rohit", title: "Quantity take-off: Tower B podium waterproofing", cat: "Quantity take-off", proj: HJW, day: -1, carried: [0], status: "IN_PROGRESS", est: 180, comments: [{ by: "rohit", text: "Waiting for the terrace section from the architect; working from the old drawing for now." }] });
  add({ who: "arjun", title: "Check contractor bill against BOQ: lift core walls", cat: "Measurement", proj: HJW, day: -6, status: "DONE", verify: true, est: 120 });
  add({ who: "meera", title: "Extra item rate justification: MS railing", cat: "Rate analysis", proj: HJW, day: -3, status: "DONE", lateHours: 20, verify: true, comments: [{ by: "meera", text: "Vendor quote came late, submitted next morning.", hoursAfter: 40 }] });
  add({ who: "arjun", title: "Renew driving licence", origin: "PERSONAL", day: 3, status: "TODO" });
  add({ who: "deepa", title: "Read revised IS 456 amendment notes", origin: "PERSONAL", day: 2, status: "IN_PROGRESS" });
  // Multi-assign batch: RA bill no. 7 measurement check, due today.
  const raBatch = randomUUID();
  add({ who: "arjun", title: "Measurement check for RA bill no. 7", cat: "Measurement", proj: HJW, priority: "HIGH", day: 0, lead: 2, status: "DONE", earlyHours: 6, batchId: raBatch, templateId: tpl.ra, checklist: RA_CHECK, verify: true, est: 240 });
  add({ who: "meera", title: "Measurement check for RA bill no. 7", cat: "Measurement", proj: HJW, priority: "HIGH", day: 0, lead: 2, status: "IN_PROGRESS", batchId: raBatch, templateId: tpl.ra, checklist: RA_CHECK, checklistDone: 3, verify: true, est: 240 });
  add({ who: "rohit", title: "Measurement check for RA bill no. 7", cat: "Measurement", proj: HJW, priority: "HIGH", day: 0, lead: 2, status: "TODO", batchId: raBatch, templateId: tpl.ra, checklist: RA_CHECK, verify: true, est: 240, seen: false });
  // Ravi to his supervisors.
  add({ who: "deepa", by: "ravi", title: "Review BOQ for BKC office fit-out before client issue", cat: "BOQ", proj: BKC, day: 2, status: "TODO", priority: "HIGH", templateId: tpl.boqReview });
  add({ who: "sneha", by: "ravi", title: "Cost-to-complete statement for Thane Residency", cat: "Documentation", proj: THN, day: -1, status: "DONE", lateHours: 3 });
  add({ who: "deepa", by: "ravi", title: "Interview two junior QS candidates", cat: "HR & admin", day: -4, status: "DONE" });

  // Sneha's team (residential QS): good, one reopened.
  add({ who: "farhan", title: "Prepare variation statement VO-12", desc: "Client asked for extra toilet blocks on floors 3 to 6.", cat: "Documentation", proj: THN, day: -2, carried: [1], status: "IN_PROGRESS", reopen: { reason: "Incomplete: plumbing items missing", daysAgo: 1 }, verify: true, est: 300 });
  add({ who: "pooja", title: "Measurement sheet for blockwork floors 3 to 5", cat: "Measurement", proj: THN, day: -1, status: "DONE", lateHours: 16 });
  add({ who: "vikas", title: "Compare tender rates for vitrified tiling", cat: "Rate analysis", proj: THN, day: 0, status: "TODO" });
  add({ who: "farhan", title: "Cement consumption reconciliation for Thane Residency", cat: "Quantity take-off", proj: THN, day: -5, status: "VERIFIED", verify: true });

  // Mahesh's team (Hinjewadi site): average.
  add({ who: "kiran", title: "Pour card for slab S5", cat: "Site inspection", proj: HJW, day: 0, status: "TODO", reassignedFrom: "amol", reassignReason: "On leave", priority: "HIGH", proof: true });
  add({ who: "amol", title: "Check scaffolding at Tower A east face", cat: "Safety", proj: HJW, day: -2, status: "CANCELLED", cancel: { reason: "DUPLICATE", note: "Covered in the weekly safety walk" } });
  add({ who: "santosh", title: "Bar bending schedule check for 8th floor beams", cat: "Site inspection", proj: HJW, day: -3, status: "IN_PROGRESS", priority: "HIGH", checklist: ["Beam B1 to B10", "Beam B11 to B20", "Lap lengths", "Cover blocks"], checklistDone: 2 });
  add({ who: "amol", title: "Cube test register update for November pours", cat: "Site inspection", proj: HJW, day: -1, status: "DONE", templateId: tpl.cube, checklist: ["Enter 7-day results", "Enter 28-day results", "Flag failed cubes to QA"] });

  // Imran's team (Thane site): weak, several overdue, blocked > 24 h.
  add({ who: "rahul", title: "Retaining wall shuttering inspection: Wing C", cat: "Site inspection", proj: THN, day: -1, status: "BLOCKED", priority: "HIGH", proof: true, blocked: { reason: "WAITING_MATERIAL", note: "Plywood sheets not delivered; vendor says Monday.", hoursAgo: 30 }, comments: [{ by: "imran", text: "Lata, can you chase the plywood vendor today?", hoursAfter: 26 }] });
  add({ who: "nitin", title: "Cube test register update for Wing B pours", cat: "Site inspection", proj: THN, day: -4, status: "TODO", templateId: tpl.cube });
  add({ who: "swati", title: "Snag list for flats 701 to 708", cat: "Site inspection", proj: THN, day: -6, carried: [-3, -1], status: "IN_PROGRESS", checklist: ["Flat 701", "Flat 702", "Flat 703", "Flat 704", "Flat 705", "Flat 706", "Flat 707", "Flat 708"], checklistDone: 5, comments: [{ by: "swati", text: "701 to 705 done. Painter still working in 706 to 708." , hoursAfter: 50 }] });
  add({ who: "swati", title: "Labour attendance reconciliation for week 48", cat: "Documentation", proj: THN, day: -5, status: "DONE", lateHours: 48 });
  add({ who: "nitin", title: "Shift site office container to Wing D", cat: "Site inspection", proj: THN, day: -3, status: "CANCELLED", cancel: { reason: "NOT_NEEDED", note: "Client allowed the office to stay till handover." } });
  add({ who: "rahul", title: "Record level readings for raft foundation Wing D", cat: "Site inspection", proj: THN, day: -2, status: "TODO", priority: "HIGH" });

  // Sunil and Anil: high-priority items across the company.
  add({ who: "mahesh", by: "sunil", title: "Close safety audit observations at Hinjewadi", cat: "Safety", proj: HJW, day: -2, status: "IN_PROGRESS", priority: "HIGH", proof: true, comments: [{ by: "mahesh", text: "7 of 11 observations closed. Edge protection on 9th floor pending." , hoursAfter: 28 }] });
  add({ who: "imran", by: "sunil", title: "Submit revised labour deployment plan for December", cat: "Documentation", proj: THN, day: -1, status: "TODO" });
  add({ who: "lata", by: "sunil", title: "Get 3 quotes for shuttering plywood", cat: "Procurement", proj: THN, day: 0, status: "IN_PROGRESS", priority: "HIGH" });
  add({ who: "harish", by: "sunil", title: "PO for ready-mix concrete M30", cat: "Procurement", proj: HJW, day: -1, status: "DONE" });
  add({ who: "ravi", by: "anil", title: "Review cost overrun on Thane Residency Phase 2", cat: "Documentation", proj: THN, day: 2, status: "IN_PROGRESS", priority: "HIGH" });
  add({ who: "sunil", by: "anil", title: "Monthly site progress presentation for directors", cat: "Documentation", day: -3, status: "DONE", lateHours: 26, priority: "HIGH" });
  add({ who: "aditya", by: "anil", title: "Submit RA bill no. 7 to Kalpataru", cat: "Billing", proj: HJW, day: 0, status: "IN_PROGRESS", priority: "HIGH" });
  add({ who: "kavita", by: "anil", title: "Close November books and share MIS", cat: "Accounts", day: 3, status: "TODO" });
  add({ who: "priya", by: "anil", title: "Finalise 2027 holiday calendar", cat: "HR & admin", day: -6, status: "DONE" });

  // Proposals waiting for a supervisor.
  const proposalMeera = add({ who: "meera", origin: "PROPOSED", title: "Prepare a checklist for BOQ review", desc: "A one-page checklist so every BOQ is reviewed the same way before issue.", cat: "Documentation", day: 3, status: "TODO" });
  const proposalSantosh = add({ who: "santosh", origin: "PROPOSED", title: "Re-survey excavation levels at Wing A", desc: "Levels on the survey sheet don't match the pile cut-off levels.", cat: "Site inspection", proj: HJW, day: 1, status: "TODO", priority: "HIGH" });

  // ── Routine work for every team (profiles make the roll-up tell a story) ──
  type Profile = { pool: string[]; pDone: number; pOnTime: number; perDay: number; maxOverdue: number; verify: number; cats: string[]; proj: (string | null)[] };
  const QS_CATS = ["Quantity take-off", "BOQ", "Rate analysis", "Measurement"];
  const SITE_CATS = ["Site inspection", "Safety", "Documentation"];
  const teams: Record<string, Profile> = {
    deepa: { pool: QS_TITLES, pDone: 0.96, pOnTime: 0.97, perDay: 0.7, maxOverdue: 0, verify: 0.6, cats: QS_CATS, proj: [HJW, HJW, BKC] },
    sneha: { pool: QS_TITLES, pDone: 0.9, pOnTime: 0.88, perDay: 0.65, maxOverdue: 1, verify: 0.3, cats: QS_CATS, proj: [THN, THN, BKC] },
    mahesh: { pool: SITE_TITLES, pDone: 0.85, pOnTime: 0.66, perDay: 0.6, maxOverdue: 2, verify: 0.2, cats: SITE_CATS, proj: [HJW] },
    imran: { pool: SITE_TITLES, pDone: 0.66, pOnTime: 0.4, perDay: 0.6, maxOverdue: 4, verify: 0, cats: SITE_CATS, proj: [THN] },
    aditya: { pool: PLB_TITLES, pDone: 0.92, pOnTime: 0.82, perDay: 0.5, maxOverdue: 1, verify: 0.3, cats: ["Billing", "Documentation"], proj: [HJW, THN] },
    priya: { pool: HR_TITLES, pDone: 0.9, pOnTime: 0.85, perDay: 0.3, maxOverdue: 1, verify: 0, cats: ["HR & admin"], proj: [null] },
    kavita: { pool: ACC_TITLES, pDone: 0.92, pOnTime: 0.8, perDay: 0.35, maxOverdue: 0, verify: 0, cats: ["Accounts"], proj: [null] },
    jignesh: { pool: CIV_TITLES, pDone: 0.8, pOnTime: 0.7, perDay: 0.35, maxOverdue: 1, verify: 0, cats: ["Site inspection"], proj: [null] },
  };
  const procurement = { pool: PRC_TITLES, pDone: 0.85, pOnTime: 0.7, perDay: 0.3, maxOverdue: 1, verify: 0, cats: ["Procurement"], proj: [HJW, THN] };
  const overdueUsed: Record<string, number> = {};
  const routine = (mgr: string, who: string, prof: Profile) => {
    const p = person(who);
    for (let off = -20; off <= 6; off++) {
      const key = addDaysKey(today, off);
      if (isWeekOff(key, p.weekOff)) continue;
      let n = rand() < prof.perDay ? 1 : 0;
      if (rand() < 0.12) n++;
      for (let i = 0; i < n; i++) {
        const title = fill(pick(prof.pool));
        const base: Spec = { who, by: mgr, title, cat: pick(prof.cats), proj: pick(prof.proj), day: off, status: "TODO", est: pick([60, 90, 120, 180, 240, 300]), verify: rand() < prof.verify, priority: rand() < 0.12 ? "HIGH" : rand() < 0.15 ? "LOW" : "NORMAL" };
        const due = istAt(key, p.shiftEnd);
        if (due.getTime() < now.getTime()) {
          if (rand() < prof.pDone || off < -10) {
            const onTime = rand() < prof.pOnTime;
            const verified = base.verify && rand() < 0.7;
            add({ ...base, status: verified ? "VERIFIED" : "DONE", ...(onTime ? {} : { lateHours: pick([2, 5, 18, 22, 40, 64]) }) });
          } else if ((overdueUsed[mgr] ?? 0) < prof.maxOverdue) {
            overdueUsed[mgr] = (overdueUsed[mgr] ?? 0) + 1;
            add({ ...base, status: rand() < 0.5 ? "IN_PROGRESS" : "TODO" });
          } else if (rand() < 0.5) {
            add({ ...base, carried: [pick([0, 1, 2])], status: rand() < 0.5 ? "IN_PROGRESS" : "TODO" });
          } else if (rand() < 0.3) {
            add({ ...base, status: "CANCELLED", cancel: { reason: "NOT_NEEDED", note: "Client dropped the item" } });
          } else {
            add({ ...base, status: "DONE", lateHours: pick([20, 26, 44]) });
          }
        } else if (off === 0) {
          const r = rand();
          add({ ...base, status: r < 0.3 ? "DONE" : r < 0.65 ? "IN_PROGRESS" : "TODO", earlyHours: between(1, 6) });
        } else {
          const r = rand();
          add({ ...base, status: r < 0.08 ? "DONE" : r < 0.3 ? "IN_PROGRESS" : "TODO", earlyHours: 24 * off + between(2, 8) });
        }
      }
    }
  };
  for (const [mgr, prof] of Object.entries(teams)) {
    for (const p of people.values()) if (p.managerId === person(mgr).id) routine(mgr, p.key, prof);
  }
  routine("sunil", "harish", procurement);
  routine("sunil", "lata", procurement);

  // ── Recurring rules and their recent occurrences ──
  const ruleStart = addDaysKey(today, -14);
  const rules = [
    { id: randomUUID(), templateId: tpl.dsr, createdBy: "mahesh", assignees: ["santosh", "amol", "kiran"], proj: HJW, freq: "DAILY" as const, byWeekdays: [] as number[], dueTime: "17:00", ifPreviousOpen: "KEEP_OPEN" as const, pDone: 0.92, maxOpen: 1 },
    { id: randomUUID(), templateId: tpl.dsr, createdBy: "imran", assignees: ["nitin", "rahul", "swati"], proj: THN, freq: "DAILY" as const, byWeekdays: [] as number[], dueTime: "17:00", ifPreviousOpen: "MARK_MISSED" as const, pDone: 0.7, maxOpen: 1 },
    { id: randomUUID(), templateId: tpl.safety, createdBy: "sunil", assignees: ["mahesh", "imran"], proj: null, freq: "WEEKLY" as const, byWeekdays: [1], dueTime: "12:00", ifPreviousOpen: "KEEP_OPEN" as const, pDone: 0.85, maxOpen: 1 },
  ];
  await prisma.recurrenceRule.createMany({
    data: rules.map((r) => ({
      id: r.id,
      tenantId: T,
      templateId: r.templateId,
      createdById: E[r.createdBy],
      assigneeEmployeeIds: r.assignees.map((k) => E[k]),
      projectId: r.proj,
      frequency: r.freq,
      byWeekdays: r.byWeekdays,
      dueTime: r.dueTime,
      startDate: dbDate(ruleStart),
      skipNonWorkingDays: true,
      ifPreviousOpen: r.ifPreviousOpen,
      lastGeneratedOn: dbDate(today),
    })),
  });
  for (const r of rules) {
    const isDsr = r.templateId === tpl.dsr;
    let open = 0;
    for (let k = ruleStart; k <= today; k = addDaysKey(k, 1)) {
      const isoDow = ((new Date(`${k}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      if (r.freq === "WEEKLY" && !r.byWeekdays.includes(isoDow)) continue;
      for (const who of r.assignees) {
        const p = person(who);
        if (isWeekOff(k, p.weekOff)) continue;
        const due = istAt(k, r.dueTime);
        const base: Spec = {
          who,
          by: r.createdBy,
          title: isDsr ? "Daily site progress report" : "Weekly safety walk",
          cat: isDsr ? "Daily report" : "Safety",
          proj: r.proj,
          day: 0,
          status: "TODO",
          origin: "RECURRING",
          proof: true,
          est: isDsr ? 30 : 90,
          checklist: isDsr ? DSR_CHECK : SAFETY_CHECK,
          templateId: r.templateId,
          recurrence: { ruleId: r.id, dateKey: k, dueTime: r.dueTime },
        };
        if (due.getTime() > now.getTime()) {
          add({ ...base, status: k === today && now.getTime() > due.getTime() - 4 * H ? "IN_PROGRESS" : "TODO", seen: false });
        } else if (rand() < r.pDone) {
          add({ ...base, status: "DONE", ...(rand() < 0.8 ? { earlyHours: rand() * 0.6 } : { lateHours: pick([1, 2, 15]) }) });
        } else if (r.ifPreviousOpen === "MARK_MISSED" && k < today) {
          add({ ...base, status: "CANCELLED", missed: true });
        } else if (open < r.maxOpen) {
          open++;
          add({ ...base, status: "TODO" });
        } else {
          add({ ...base, status: "DONE", lateHours: pick([14, 16, 20]) });
        }
      }
    }
  }

  // ── Write tasks and children ──
  await prisma.task.createMany({ data: taskRows });
  await prisma.taskChecklistItem.createMany({ data: checkRows });
  await prisma.taskStatusHistory.createMany({ data: histRows });
  await prisma.taskComment.createMany({ data: commentRows });

  // Proposals: approval request with one step for the reporting manager.
  for (const [taskId, who] of [[proposalMeera, "meera"], [proposalSantosh, "santosh"]] as const) {
    const t = taskRows.find((x) => x.id === taskId)!;
    const req = await prisma.approvalRequest.create({
      data: {
        tenantId: T,
        module: "tasks",
        requestType: "TASK_PROPOSAL",
        entityType: "Task",
        entityId: taskId,
        requesterEmployeeId: E[who],
        summary: { title: t.title },
        createdAt: t.createdAt as Date,
        steps: { create: [{ tenantId: T, order: 1, approverEmployeeId: E[managerKey(who)] }] },
      },
    });
    await prisma.task.update({ where: { id: taskId }, data: { approvalRequestId: req.id } });
  }

  // ── Timesheets with device punches ──
  const tsPeople = ["deepa", "arjun", "meera", "rohit", "sneha", "farhan", "pooja", "vikas", "shruti", "yash", "tanvi", "manoj", "sakshi"].filter((k) => people.has(k));
  const thisWeek = weekStartKey(today);
  const weeks = [addDaysKey(thisWeek, -14), addDaysKey(thisWeek, -7), thisWeek];
  const firstDay = weeks[0];
  const existingPunch = await prisma.rawPunch.findMany({
    where: { tenantId: T, employeeId: { in: tsPeople.map((k) => E[k]) }, punchUtc: { gte: istStartOfDay(firstDay), lt: istStartOfDay(addDaysKey(today, 1)) } },
    select: { employeeId: true, punchUtc: true },
  });
  const punchedDays = new Set(existingPunch.map((r) => `${r.employeeId}:${istDateKey(r.punchUtc)}`));
  const lastWeek = weeks[1];
  const dayOf = (week: string, isoDow: number) => addDaysKey(week, isoDow - 1);
  // Days that differ from the device on purpose (amber = logged well below, red = logged above).
  const special: Record<string, "amber" | "red" | "incomplete"> = {
    [`arjun:${dayOf(lastWeek, 2)}`]: "amber",
    [`arjun:${dayOf(lastWeek, 4)}`]: "red",
    [`meera:${dayOf(lastWeek, 3)}`]: "amber",
    [`rohit:${dayOf(thisWeek, 2)}`]: "incomplete",
    [`farhan:${dayOf(thisWeek, 1)}`]: "amber",
    [`yash:${dayOf(lastWeek, 5)}`]: "red",
  };
  const punchRows: Prisma.RawPunchCreateManyInput[] = [];
  const sheetRows: Prisma.TimesheetCreateManyInput[] = [];
  const entryRows: Prisma.TimesheetEntryCreateManyInput[] = [];
  const requests: { sheetId: string; who: string; approver: string; status: "APPROVED" | "PENDING" | "REJECTED"; submittedAt: Date; decidedAt: Date | null; comment: string | null; title: string; when: string }[] = [];
  const projOf = (k: string) => (["sneha", "farhan", "pooja", "vikas"].includes(k) ? THN : ["shruti", "yash", "tanvi"].includes(k) ? pick([HJW, THN]) : ["manoj", "sakshi"].includes(k) ? null : HJW);
  const fmtRange = (from: string, to: string) => {
    const f = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
    return `${f(from)} – ${f(to)}`;
  };
  const addPunch = (p: Person, key: string, min: number, dir: "IN" | "OUT") => {
    const local = new Date(`${key}T${hhmm(min)}:00Z`);
    const utc = istAt(key, hhmm(min));
    if (utc.getTime() > now.getTime()) return;
    punchRows.push({ tenantId: T, dedupeKey: `${PUNCH_TAG}${p.key}-${key}-${dir}`, source: "MANUAL_IMPORT", ebioCode: p.biometricCode, employeeId: p.id, punchLocal: local, punchUtc: utc, direction: dir, flags: [], payload: { demo: true, seededBy: "tasks", note: "Imported device log (demo data)" } });
  };

  for (const who of tsPeople) {
    const p = person(who);
    const approverKey = managerKey(who);
    const mine = built.filter((t) => t.assignee === p.id && t.status !== "CANCELLED" && t.proposalStatus !== "PENDING");
    for (const week of weeks) {
      const sheetId = randomUUID();
      const days = Array.from({ length: 7 }, (_, i) => addDaysKey(week, i));
      let total = 0;
      let device = 0;
      const flags = { amber: [] as string[], red: [] as string[], incomplete: [] as string[] };
      for (const key of days) {
        if (key >= today || isWeekOff(key, p.weekOff)) continue;
        const startMin = toMin(p.shiftStart) - between(5, 20);
        const endMin = toMin(p.shiftEnd) + between(0, 45);
        const kind = special[`${who}:${key}`];
        const havePunch = punchedDays.has(`${p.id}:${key}`);
        let dev: number | null = endMin - startMin;
        if (!havePunch) {
          addPunch(p, key, startMin, "IN");
          if (kind !== "incomplete") addPunch(p, key, endMin, "OUT");
        } else dev = null; // attendance already has punches for that day; leave them alone
        if (kind === "incomplete") dev = null;
        const baseDev = dev ?? 540;
        let logged = kind === "amber" ? baseDev - between(150, 210) : kind === "red" ? baseDev + between(35, 70) : baseDev - between(20, 55);
        if (kind === "incomplete") logged = 480;
        logged = round15(logged);
        if (dev !== null) device += dev;
        if (kind === "amber") flags.amber.push(key);
        if (kind === "red") flags.red.push(key);
        if (kind === "incomplete") flags.incomplete.push(key);
        // Split the day: up to two tasks worked that day, then project or activity time.
        const dayStart = istStartOfDay(key).getTime();
        const dayEnd = dayStart + 24 * H;
        const worked = mine.filter((t) => {
          const s = (t.startedAt ?? t.originalDueAt ?? new Date(0)).getTime();
          const e = (t.doneAt ?? now).getTime();
          return s < dayEnd && e >= dayStart;
        });
        let left = logged;
        for (const t of worked.slice(0, 2)) {
          if (left < 60) break;
          const m = Math.min(left - 30, round15(between(90, 240)));
          if (m < 15) break;
          const doneThatDay = !!t.doneAt && t.doneAt.getTime() >= dayStart && t.doneAt.getTime() < dayEnd;
          entryRows.push({ id: randomUUID(), tenantId: T, timesheetId: sheetId, employeeId: p.id, workDate: dbDate(key), taskId: t.id, projectId: t.projectId, minutes: m, source: !U[who] ? "TEAM_ENTRY" : doneThatDay ? "TASK_DONE" : "MANUAL", enteredById: U[who] ?? U[approverKey] ?? Object.values(U)[0], note: null });
          left -= m;
        }
        const meet = left >= 120 && rand() < 0.5 ? round15(between(30, 60)) : 0;
        if (meet) {
          entryRows.push({ id: randomUUID(), tenantId: T, timesheetId: sheetId, employeeId: p.id, workDate: dbDate(key), activityTypeId: act.MEET, minutes: meet, note: pick(["Weekly QS review", "Client coordination call", "Site progress meeting", "Team stand-up"]), source: U[who] ? "MANUAL" : "TEAM_ENTRY", enteredById: U[who] ?? U[approverKey] ?? Object.values(U)[0] });
          left -= meet;
        }
        if (left >= 15) {
          const proj = projOf(who);
          const code = ["shruti", "yash", "tanvi"].includes(who) ? "BILL" : ["manoj", "sakshi"].includes(who) ? "ADMIN" : p.site && rand() < 0.5 ? "SITE" : rand() < 0.2 ? "DOC" : "QS";
          entryRows.push({ id: randomUUID(), tenantId: T, timesheetId: sheetId, employeeId: p.id, workDate: dbDate(key), projectId: code === "ADMIN" ? null : proj, activityTypeId: act[code], minutes: left, note: kind === "amber" && who === "meera" ? "Office work" : null, source: U[who] ? "MANUAL" : "TEAM_ENTRY", enteredById: U[who] ?? U[approverKey] ?? Object.values(U)[0] });
        }
        total += logged;
      }
      if (!total) continue;
      // Status for this week.
      let status: "DRAFT" | "SUBMITTED" | "RETURNED" | "APPROVED" = "DRAFT";
      if (week === weeks[0]) status = "APPROVED";
      if (week === weeks[1]) status = who === "arjun" ? "SUBMITTED" : who === "meera" ? "RETURNED" : who === "vikas" ? "DRAFT" : "APPROVED";
      const submittedAt = status === "DRAFT" ? null : clampPast(istAt(addDaysKey(week, 7), `${String(between(9, 11))}:${String(between(10, 50))}`), 30);
      const decidedAt = status === "APPROVED" || status === "RETURNED" ? clampPast(new Date(submittedAt!.getTime() + between(20, 30) * H), 20) : null;
      const comment = status === "RETURNED" ? `${new Date(`${dayOf(lastWeek, 3)}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" })} shows far fewer hours than the device. Add the site visit time and resubmit.` : null;
      sheetRows.push({
        id: sheetId,
        tenantId: T,
        employeeId: p.id,
        mode: "TASK",
        periodStart: dbDate(week),
        periodEnd: dbDate(addDaysKey(week, 6)),
        status,
        totalMinutes: total,
        deviceMinutes: status === "DRAFT" ? null : device,
        flags: status === "DRAFT" ? {} : flags,
        employeeNote: who === "arjun" && status === "SUBMITTED" ? "Thursday includes the evening call with Kalpataru's QS." : null,
        approverComment: comment,
        submittedAt,
        approvedAt: status === "APPROVED" ? decidedAt : null,
        approvedById: status === "APPROVED" ? (U[approverKey] ?? null) : null,
        approverEmployeeId: status === "DRAFT" ? null : E[approverKey],
        lockedAt: status === "APPROVED" ? decidedAt : null,
        round: status === "RETURNED" ? 2 : 1,
      });
      if (status !== "DRAFT") {
        requests.push({ sheetId, who, approver: approverKey, status: status === "SUBMITTED" ? "PENDING" : status === "RETURNED" ? "REJECTED" : "APPROVED", submittedAt: submittedAt!, decidedAt, comment, title: `Timesheet · ${formatMinutes(total)} logged`, when: fmtRange(week, addDaysKey(week, 6)) });
      }
    }
  }
  // Today's first punch for people already in (board "not punched" badge).
  for (const who of tsPeople) {
    const p = person(who);
    if (isWeekOff(today, p.weekOff) || punchedDays.has(`${p.id}:${today}`) || who === "vikas") continue;
    addPunch(p, today, toMin(p.shiftStart) - between(5, 20), "IN");
  }
  await prisma.rawPunch.createMany({ data: punchRows, skipDuplicates: true });
  await prisma.timesheet.createMany({ data: sheetRows });
  await prisma.timesheetEntry.createMany({ data: entryRows });
  // Meera's returned week: a line comment from Deepa.
  const meeraSheet = sheetRows.find((s) => s.employeeId === E.meera && s.status === "RETURNED");
  if (meeraSheet) {
    await prisma.timesheetEntry.updateMany({ where: { timesheetId: meeraSheet.id as string, workDate: dbDate(dayOf(lastWeek, 3)) }, data: { approverComment: "You were at Hinjewadi from 2 pm; log it as Site visit." } });
  }
  // Logged minutes on tasks = sum of their entries.
  const loggedByTask = new Map<string, number>();
  for (const e of entryRows) if (e.taskId) loggedByTask.set(e.taskId, (loggedByTask.get(e.taskId) ?? 0) + e.minutes);
  for (const [taskId, minutes] of loggedByTask) await prisma.task.update({ where: { id: taskId }, data: { loggedMinutes: minutes } });

  for (const r of requests) {
    const req = await prisma.approvalRequest.create({
      data: {
        tenantId: T,
        module: "tasks",
        requestType: "TIMESHEET",
        entityType: "Timesheet",
        entityId: r.sheetId,
        requesterEmployeeId: E[r.who],
        status: r.status,
        decidedAt: r.decidedAt,
        createdAt: r.submittedAt,
        summary: { title: r.title, when: r.when, reason: r.who === "arjun" && r.status === "PENDING" ? "Device hours differ on 2 days" : null },
        steps: {
          create: [{ tenantId: T, order: 1, approverEmployeeId: E[r.approver], status: r.status === "PENDING" ? "WAITING" : r.status, decidedAt: r.decidedAt, comment: r.comment, actedByUserId: r.status === "PENDING" ? null : (U[r.approver] ?? null) }],
        },
      },
    });
    await prisma.timesheet.update({ where: { id: r.sheetId }, data: { approvalRequestId: req.id } });
  }

  // ── Notifications (the Updates page) ──
  const ago = (h: number) => new Date(now.getTime() - h * H);
  const read = (h: number) => ago(h);
  const findTask = (title: string, who: string) => built.find((t) => t.title === title && t.assignee === E[who]);
  const n = (to: string, kind: string, title: string, body: string | null, href: string, hoursAgo: number, opts: { taskId?: string; actor?: string; readHoursAgo?: number; count?: number } = {}) => ({
    tenantId: T,
    recipientEmployeeId: E[to],
    kind,
    title,
    body,
    href,
    taskId: opts.taskId ?? null,
    actorEmployeeId: opts.actor ? E[opts.actor] : null,
    count: opts.count ?? 1,
    readAt: opts.readHoursAgo !== undefined ? read(opts.readHoursAgo) : null,
    createdAt: ago(hoursAgo),
  });
  const blockedT = findTask("Retaining wall shuttering inspection: Wing C", "rahul");
  const raArjun = findTask("Measurement check for RA bill no. 7", "arjun");
  const boqArjun = findTask("BOQ for Hinjewadi Tower B 7th floor slab", "arjun");
  const vo12 = findTask("Prepare variation statement VO-12", "farhan");
  const notes = [
    n("deepa", "task.proposed", "Meera proposed a task", "Prepare a checklist for BOQ review", "/team?tab=proposals", 20, { taskId: proposalMeera, actor: "meera" }),
    n("deepa", "timesheet.submitted", "Arjun submitted a timesheet", `${fmtRange(lastWeek, addDaysKey(lastWeek, 6))}`, `/timesheets/team?week=${lastWeek}`, 60, { actor: "arjun" }),
    n("deepa", "task.done", "Arjun finished a task", "Measurement check for RA bill no. 7", `/tasks/${raArjun?.id ?? ""}`, 5, { taskId: raArjun?.id, actor: "arjun" }),
    n("deepa", "task.eod_summary", "Your team's day", "Today: 6 tasks · 6 done · 0 pending. On time 100%.", "/team/summary", 33, { readHoursAgo: 32 }),
    n("arjun", "task.assigned", "Deepa assigned you 2 tasks", "Measurement check for RA bill no. 7", "/tasks", 50, { actor: "deepa", count: 2, readHoursAgo: 49 }),
    n("arjun", "task.verified", "Your task was checked", "BOQ for Hinjewadi Tower B 7th floor slab", `/tasks/${boqArjun?.id ?? ""}`, 18, { taskId: boqArjun?.id, actor: "deepa" }),
    n("meera", "timesheet.returned", "Your timesheet needs changes", "Add the site visit time and resubmit.", `/timesheets?week=${lastWeek}`, 40, { actor: "deepa" }),
    n("imran", "task.blocked", "Rahul is blocked", "Retaining wall shuttering inspection: Wing C: Waiting for material", `/tasks/${blockedT?.id ?? ""}`, 30, { taskId: blockedT?.id, actor: "rahul" }),
    n("sunil", "task.blocked", "Rahul is blocked", "Retaining wall shuttering inspection: Wing C: Waiting for material", `/tasks/${blockedT?.id ?? ""}`, 30, { taskId: blockedT?.id, actor: "rahul", readHoursAgo: 28 }),
    n("imran", "task.eod_summary", "Your team's day", "Overdue tasks are piling up. Open the summary to carry forward or reassign.", "/team/summary", 10),
    n("mahesh", "task.proposed", "Santosh proposed a task", "Re-survey excavation levels at Wing A", "/team?tab=proposals", 14, { taskId: proposalSantosh, actor: "santosh" }),
    n("farhan", "task.reopened", "A task was reopened", "Prepare variation statement VO-12: Incomplete: plumbing items missing", `/tasks/${vo12?.id ?? ""}`, 24, { taskId: vo12?.id, actor: "sneha", readHoursAgo: 22 }),
    n("kiran", "task.assigned", "Mahesh assigned you a task", "Pour card for slab S5", "/tasks", 3, { actor: "mahesh" }),
    n("anil", "task.md_digest", "Daily work digest", "Open the digest for supervisor-wise numbers and the attention list.", "/team?view=digest&kind=daily", 20, { readHoursAgo: 19 }),
    n("ravi", "task.eod_summary", "Your team's day", "Both QS teams are on track. One reopened variation statement at Thane.", "/team/summary", 33, { readHoursAgo: 30 }),
  ];
  await prisma.workNotification.createMany({ data: notes });

  // ── Stored summaries (what the 7 pm summary and 8:30 digest said) ──
  const snaps: Prisma.TaskSummarySnapshotCreateManyInput[] = [];
  const eodManagers = ["deepa", "sneha", "mahesh", "imran", "ravi"];
  const kpiTasks = built.filter((t) => t.proposalStatus !== "PENDING");
  for (const mk of eodManagers) {
    const m = person(mk);
    let k = addDaysKey(today, -1);
    let made = 0;
    for (let guard = 0; guard < 10 && made < 3; guard++, k = addDaysKey(k, -1)) {
      if (isWeekOff(k, m.weekOff)) continue;
      const period = { start: istStartOfDay(k), end: istStartOfDay(addDaysKey(k, 1)) };
      const asAt = istAt(k, "19:00");
      const team = [...people.values()].filter((p) => p.managerId === m.id);
      const mine = kpiTasks.filter((t) => team.some((p) => p.id === t.assignee));
      const total = computeMetrics(mine, period, asAt);
      const perPerson = team.map((p) => {
        const pm = computeMetrics(mine.filter((t) => t.assignee === p.id), period, asAt);
        return { id: p.id, name: p.name, assigned: pm.assigned, done: pm.done, pending: pm.pending, overdue: pm.overdue, onTimePct: pm.onTimePct };
      });
      const pending = mine.filter((t) => {
        const o = (t.originalDueAt ?? t.dueAt)!.getTime();
        const open = t.status !== "CANCELLED" && !(t.doneAt && t.doneAt.getTime() <= asAt.getTime());
        return open && o < period.end.getTime();
      });
      const acted = !(mk === "imran" && made === 0);
      snaps.push({
        tenantId: T,
        kind: "MANAGER_EOD",
        recipientEmployeeId: m.id,
        scopeManagerId: m.id,
        periodStart: dbDate(k),
        periodEnd: dbDate(k),
        headline: summaryHeadline(total, "Today"),
        metrics: { total, people: perPerson } as unknown as Prisma.InputJsonValue,
        pendingTaskIds: pending.map((t) => t.id),
        generatedAt: asAt,
        sentAt: total.assigned || total.pending ? asAt : null,
        readAt: acted ? new Date(asAt.getTime() + 25 * M) : null,
        actedAt: acted && pending.length ? new Date(asAt.getTime() + 40 * M) : null,
      });
      made++;
    }
  }
  {
    const anil = person("anil");
    let k = addDaysKey(today, -1);
    let made = 0;
    const direct = [...people.values()].filter((p) => p.managerId === anil.id);
    for (let guard = 0; guard < 10 && made < 3; guard++, k = addDaysKey(k, -1)) {
      if (isWeekOff(k, anil.weekOff)) continue;
      const period = { start: istStartOfDay(k), end: istStartOfDay(addDaysKey(k, 1)) };
      const sendAt = istAt(addDaysKey(k, 1), "08:30");
      if (sendAt.getTime() > now.getTime()) continue;
      const company = computeMetrics(kpiTasks, period, sendAt);
      const rows = direct.map((mgr) => {
        const tree = new Set<string>();
        const stack = [mgr.id];
        while (stack.length) {
          const x = stack.pop()!;
          for (const p of people.values()) if (p.managerId === x && !tree.has(p.id)) (tree.add(p.id), stack.push(p.id));
        }
        const snapIds = new Set([mgr.id, ...tree]);
        const mt = kpiTasks.filter((t) => t.teamManagerIdSnapshot && snapIds.has(t.teamManagerIdSnapshot) && t.assignee !== mgr.id);
        return { id: mgr.id, name: mgr.name, ...computeMetrics(mt, period, sendAt) };
      });
      const headline = `Yesterday: ${company.assigned} tasks · ${company.done} done · ${company.pending} pending · ${company.overdue} overdue${company.onTimePct !== null ? ` · on time ${company.onTimePct}%` : ""}`;
      snaps.push({ tenantId: T, kind: "MD_DAILY", recipientEmployeeId: anil.id, periodStart: dbDate(k), periodEnd: dbDate(k), headline, metrics: { company, rows } as unknown as Prisma.InputJsonValue, generatedAt: sendAt, sentAt: sendAt, readAt: made > 0 ? new Date(sendAt.getTime() + 30 * M) : null });
      made++;
    }
  }
  await prisma.taskSummarySnapshot.createMany({ data: snaps });

  // ── Summary ──
  const byStatus = new Map<string, number>();
  for (const t of taskRows) byStatus.set(t.status as string, (byStatus.get(t.status as string) ?? 0) + 1);
  const overdue = built.filter((t) => ["TODO", "IN_PROGRESS", "BLOCKED"].includes(t.status) && t.dueAt && t.dueAt < now && !t.isPrivate).length;
  console.log("  tasks:", {
    tasks: taskRows.length,
    ...Object.fromEntries(byStatus),
    overdue,
    carried: taskRows.filter((t) => (t.carryForwardCount ?? 0) > 0).length,
    recurring: taskRows.filter((t) => t.origin === "RECURRING").length,
    checklistItems: checkRows.length,
    history: histRows.length,
    comments: commentRows.length,
    proposals: 2,
    templates: 6,
    rules: rules.length,
    notifications: notes.length,
    summaries: snaps.length,
    timesheets: sheetRows.length,
    timesheetEntries: entryRows.length,
    approvalRequests: requests.length + 2,
    rawPunches: punchRows.length,
  });
}

export const tasksSeed: ModuleSeed = { key: "tasks", wipe, seed };
