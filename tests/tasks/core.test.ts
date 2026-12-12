// Pure rules of the tasks module (src/lib/services/tasks/core.ts), pinned to
// docs/spec.md §7.1 (due chips, statuses, transitions), §7.3 (recurrence),
// §7.8 (the done/pending measures) and §8.1–8.2 (hours, validation, gap flags).
// All instants are written in UTC with the IST wall clock in a comment.
import { describe, expect, it } from "vitest";
import {
  addDaysKey,
  checkTransition,
  computeMetrics,
  countsInKpis,
  daysOverdue,
  describeRecurrence,
  formatDelay,
  formatMinutes,
  gapFlag,
  isDoneLate,
  isDueSoon,
  isOverdue,
  isTimesheetEditable,
  isWeekOff,
  isWorkingDay,
  istAt,
  istDateKey,
  istStartOfDay,
  lateLabel,
  nextWorkingDay,
  occursOn,
  parseHours,
  previousPeriod,
  resolveDue,
  resolvePeriod,
  summaryHeadline,
  trend,
  validateEntry,
  weekStartKey,
  type MetricTask,
  type Metrics,
  type TaskActorRole,
  type TaskStatusKey,
} from "@/lib/services/tasks/core";

const OFFICE = { days: [0], saturdays: [2, 4] }; // Sunday + 2nd and 4th Saturday
const SITE = { days: [0], saturdays: [] }; // Sunday only
const TENANT_STYLE = { weekOff: [0], alternateSaturdaysOff: [2, 4] }; // Tenant.workingWeek keys

// Thu 10 Dec 2026 10:30 IST
const THU_1030 = new Date("2026-12-10T05:00:00Z");

describe("IST calendar helpers", () => {
  it("puts an instant on the IST calendar day, not the UTC one", () => {
    expect(istDateKey(new Date("2026-12-10T18:29:59Z"))).toBe("2026-12-10"); // 23:59:59 IST
    expect(istDateKey(new Date("2026-12-10T18:30:00Z"))).toBe("2026-12-11"); // 00:00 IST next day
    expect(istStartOfDay("2026-12-11").toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(istAt("2026-12-10", "18:30").toISOString()).toBe("2026-12-10T13:00:00.000Z");
  });
  it("finds the Monday of the week", () => {
    expect(weekStartKey("2026-12-10")).toBe("2026-12-07");
    expect(weekStartKey("2026-12-13")).toBe("2026-12-07"); // Sunday belongs to the week before
    expect(weekStartKey("2026-12-07")).toBe("2026-12-07");
  });
});

describe("week offs and working days", () => {
  it("knows 2nd and 4th Saturdays and Sundays", () => {
    expect(isWeekOff("2026-12-05", OFFICE)).toBe(false); // 1st Saturday
    expect(isWeekOff("2026-12-12", OFFICE)).toBe(true); // 2nd Saturday
    expect(isWeekOff("2026-12-19", OFFICE)).toBe(false); // 3rd Saturday
    expect(isWeekOff("2026-12-26", OFFICE)).toBe(true); // 4th Saturday
    expect(isWeekOff("2026-12-13", OFFICE)).toBe(true); // Sunday
    expect(isWeekOff("2026-12-12", SITE)).toBe(false); // site staff work every Saturday
  });
  it("reads the tenant's workingWeek key names too", () => {
    expect(isWeekOff("2026-12-12", TENANT_STYLE)).toBe(true);
    expect(isWeekOff("2026-12-11", TENANT_STYLE)).toBe(false);
  });
  it("skips week offs, holidays and leave for the next working day (carry forward)", () => {
    expect(nextWorkingDay("2026-12-11", { weekOff: OFFICE })).toBe("2026-12-14"); // Fri -> Mon (2nd Sat + Sun)
    expect(nextWorkingDay("2026-12-11", { weekOff: SITE })).toBe("2026-12-12");
    expect(nextWorkingDay("2026-12-10", { weekOff: OFFICE, holidays: new Set(["2026-12-11"]) })).toBe("2026-12-14");
    expect(nextWorkingDay("2026-12-10", { weekOff: OFFICE, leaveDays: new Set(["2026-12-11", "2026-12-14"]) })).toBe("2026-12-15");
    expect(isWorkingDay("2026-12-10", { weekOff: OFFICE, holidays: new Set(["2026-12-10"]) })).toBe(false);
  });
});

describe("resolveDue (due chips, spec §7.1)", () => {
  it("Today and Tomorrow use the assignee's shift end, 18:30 when there is no shift", () => {
    expect(resolveDue("TODAY", { now: THU_1030, shiftEnd: "17:00" }).toISOString()).toBe("2026-12-10T11:30:00.000Z");
    expect(resolveDue("TODAY", { now: THU_1030 }).toISOString()).toBe("2026-12-10T13:00:00.000Z");
    expect(resolveDue("TOMORROW", { now: THU_1030, shiftEnd: "18:30" }).toISOString()).toBe("2026-12-11T13:00:00.000Z");
  });
  it("uses the IST day: 01:00 IST Friday is already Friday", () => {
    const fri0100 = new Date("2026-12-10T19:30:00Z");
    expect(istDateKey(resolveDue("TODAY", { now: fri0100 }))).toBe("2026-12-11");
  });
  it("after shift end, Today still means today's shift end (in the past; createTasks refuses it)", () => {
    const thu1900 = new Date("2026-12-10T13:30:00Z");
    const due = resolveDue("TODAY", { now: thu1900, shiftEnd: "18:30" });
    expect(due.toISOString()).toBe("2026-12-10T13:00:00.000Z");
    expect(due.getTime()).toBeLessThan(thu1900.getTime());
  });
  it("Tomorrow does not skip a week off: Friday's Tomorrow is the 2nd Saturday (the sheet warns instead)", () => {
    const fri = new Date("2026-12-11T05:00:00Z");
    const due = resolveDue("TOMORROW", { now: fri, weekOff: OFFICE });
    expect(istDateKey(due)).toBe("2026-12-12");
    expect(isWeekOff(istDateKey(due), OFFICE)).toBe(true);
  });
  it("This week = last working day of the week at shift end", () => {
    // Week 7–13 Dec: Sunday off, 12 Dec is the 2nd Saturday -> Friday 11 Dec for office staff.
    expect(istDateKey(resolveDue("THIS_WEEK", { now: THU_1030, weekOff: OFFICE }))).toBe("2026-12-11");
    // Site staff work Saturdays.
    expect(resolveDue("THIS_WEEK", { now: THU_1030, weekOff: SITE, shiftEnd: "17:00" }).toISOString()).toBe("2026-12-12T11:30:00.000Z");
    // Week 30 Nov – 6 Dec: 5 Dec is the 1st Saturday, a working day.
    expect(istDateKey(resolveDue("THIS_WEEK", { now: new Date("2026-12-01T05:00:00Z"), weekOff: OFFICE }))).toBe("2026-12-05");
    // Default rule (no weekOff passed) is Sunday only.
    expect(istDateKey(resolveDue("THIS_WEEK", { now: THU_1030 }))).toBe("2026-12-12");
  });
  it("This week never goes before today", () => {
    const sun = new Date("2026-12-13T05:00:00Z");
    expect(istDateKey(resolveDue("THIS_WEEK", { now: sun, weekOff: OFFICE }))).toBe("2026-12-13");
  });
  it("Pick uses the picked date and time, or shift end", () => {
    expect(resolveDue("PICK", { now: THU_1030, pickedDate: "2026-12-15", pickedTime: "11:00" }).toISOString()).toBe("2026-12-15T05:30:00.000Z");
    expect(resolveDue("PICK", { now: THU_1030, pickedDate: "2026-12-15", shiftEnd: "17:00" }).toISOString()).toBe("2026-12-15T11:30:00.000Z");
    expect(() => resolveDue("PICK", { now: THU_1030 })).toThrow(/Pick a due date/);
  });
});

describe("derived states", () => {
  const due = new Date("2026-12-10T13:00:00Z"); // 18:30 IST
  it("overdue = open and current due before now", () => {
    expect(isOverdue({ status: "TODO", dueAt: due }, new Date("2026-12-10T13:01:00Z"))).toBe(true);
    expect(isOverdue({ status: "BLOCKED", dueAt: due }, new Date("2026-12-10T13:01:00Z"))).toBe(true);
    expect(isOverdue({ status: "TODO", dueAt: due }, due)).toBe(false); // exactly at due is not overdue yet
    expect(isOverdue({ status: "DONE", dueAt: due }, new Date("2026-12-11T00:00:00Z"))).toBe(false);
    expect(isOverdue({ status: "CANCELLED", dueAt: due }, new Date("2026-12-11T00:00:00Z"))).toBe(false);
    expect(isOverdue({ status: "TODO", dueAt: null }, new Date("2030-01-01T00:00:00Z"))).toBe(false);
  });
  it("due soon = open and due within the lead time", () => {
    expect(isDueSoon({ status: "TODO", dueAt: due }, new Date("2026-12-10T11:30:00Z"))).toBe(true); // 1.5 h before
    expect(isDueSoon({ status: "TODO", dueAt: due }, new Date("2026-12-10T10:30:00Z"))).toBe(false); // 2.5 h before
    expect(isDueSoon({ status: "TODO", dueAt: due }, new Date("2026-12-10T10:30:00Z"), 180)).toBe(true);
    expect(isDueSoon({ status: "TODO", dueAt: due }, new Date("2026-12-10T13:30:00Z"))).toBe(false); // already overdue
  });
  it("done late is measured against originalDueAt, never the carried due", () => {
    const orig = new Date("2026-12-09T13:00:00Z");
    expect(isDoneLate({ status: "DONE", doneAt: new Date("2026-12-10T10:00:00Z"), originalDueAt: orig })).toBe(true);
    expect(isDoneLate({ status: "VERIFIED", doneAt: orig, originalDueAt: orig })).toBe(false); // on the minute = on time
    expect(isDoneLate({ status: "TODO", doneAt: null, originalDueAt: orig })).toBe(false);
    expect(lateLabel(new Date("2026-12-10T10:00:00Z"), orig)).toBe("Done 1 day late");
    expect(lateLabel(new Date("2026-12-09T16:00:00Z"), orig)).toBe("Done 3h late");
    expect(lateLabel(new Date("2026-12-09T12:00:00Z"), orig)).toBeNull();
  });
  it("days overdue counts IST calendar days", () => {
    expect(daysOverdue(new Date("2026-12-04T13:00:00Z"), THU_1030)).toBe(6);
    expect(daysOverdue(new Date("2026-12-10T04:00:00Z"), THU_1030)).toBe(0);
  });
});

describe("checkTransition (spec §7.1 status transitions)", () => {
  const assignee: TaskActorRole = { isAssignee: true, isAssigner: false, isVerifier: false, isManagerInScope: false };
  const assigner: TaskActorRole = { isAssignee: false, isAssigner: true, isVerifier: true, isManagerInScope: false };
  const manager: TaskActorRole = { isAssignee: false, isAssigner: false, isVerifier: true, isManagerInScope: true };
  const stranger: TaskActorRole = { isAssignee: false, isAssigner: false, isVerifier: false, isManagerInScope: false };
  const verifierOnly: TaskActorRole = { isAssignee: false, isAssigner: false, isVerifier: true, isManagerInScope: false };
  const now = THU_1030;
  const ok = (r: ReturnType<typeof checkTransition>) => r.ok;

  it("the assignee moves freely between open states and to Done (direct to Done allowed)", () => {
    const pairs: [TaskStatusKey, TaskStatusKey][] = [
      ["TODO", "IN_PROGRESS"], ["TODO", "BLOCKED"], ["TODO", "DONE"],
      ["IN_PROGRESS", "TODO"], ["IN_PROGRESS", "BLOCKED"], ["IN_PROGRESS", "DONE"],
      ["BLOCKED", "TODO"], ["BLOCKED", "IN_PROGRESS"], ["BLOCKED", "DONE"],
    ];
    for (const [f, t] of pairs) expect(ok(checkTransition(f, t, assignee, { now })), `${f}->${t}`).toBe(true);
  });
  it("nobody else changes an open task's working status, except a manager resolving or marking Blocked", () => {
    expect(ok(checkTransition("TODO", "IN_PROGRESS", assigner, { now }))).toBe(false);
    expect(ok(checkTransition("TODO", "DONE", manager, { now }))).toBe(false);
    expect(ok(checkTransition("BLOCKED", "IN_PROGRESS", manager, { now }))).toBe(true); // Resolve
    expect(ok(checkTransition("IN_PROGRESS", "BLOCKED", manager, { now }))).toBe(true);
    expect(ok(checkTransition("BLOCKED", "DONE", manager, { now }))).toBe(false);
    expect(ok(checkTransition("BLOCKED", "IN_PROGRESS", assigner, { now }))).toBe(false); // assigner outside the line can't resolve
  });
  it("same state is refused", () => {
    expect(checkTransition("TODO", "TODO", assignee, { now })).toEqual({ ok: false, reason: "The task is already in that state." });
  });
  it("undo Done works for the assignee within 15 minutes only", () => {
    const doneAt = new Date(now.getTime() - 14 * 60_000);
    expect(ok(checkTransition("DONE", "TODO", assignee, { now, doneAt }))).toBe(true);
    expect(ok(checkTransition("DONE", "IN_PROGRESS", assignee, { now, doneAt }))).toBe(true);
    expect(ok(checkTransition("DONE", "IN_PROGRESS", assignee, { now, doneAt: new Date(now.getTime() - 15 * 60_000) }))).toBe(true); // boundary
    const late = checkTransition("DONE", "TODO", assignee, { now, doneAt: new Date(now.getTime() - 16 * 60_000) });
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.reason).toMatch(/15 minutes/);
  });
  it("after Done only the verifier or a manager reopens, and only back to To do", () => {
    expect(ok(checkTransition("DONE", "TODO", verifierOnly, { now, doneAt: new Date(0) }))).toBe(true);
    expect(ok(checkTransition("DONE", "TODO", manager, { now, doneAt: new Date(0) }))).toBe(true);
    expect(ok(checkTransition("DONE", "IN_PROGRESS", manager, { now, doneAt: new Date(0) }))).toBe(false);
    expect(ok(checkTransition("DONE", "TODO", stranger, { now, doneAt: new Date(0) }))).toBe(false);
  });
  it("Done -> Verified only by the verifier", () => {
    expect(ok(checkTransition("DONE", "VERIFIED", verifierOnly, { now }))).toBe(true);
    expect(ok(checkTransition("DONE", "VERIFIED", assignee, { now }))).toBe(false);
    expect(ok(checkTransition("TODO", "VERIFIED", verifierOnly, { now }))).toBe(false);
  });
  it("Verified can be reopened within 7 days by the verifier or a manager", () => {
    const sixDays = new Date(now.getTime() - 6 * 86400_000);
    const eightDays = new Date(now.getTime() - 8 * 86400_000);
    expect(ok(checkTransition("VERIFIED", "TODO", verifierOnly, { now, verifiedAt: sixDays }))).toBe(true);
    expect(ok(checkTransition("VERIFIED", "TODO", manager, { now, verifiedAt: sixDays }))).toBe(true);
    expect(ok(checkTransition("VERIFIED", "TODO", manager, { now, verifiedAt: eightDays }))).toBe(false);
    expect(ok(checkTransition("VERIFIED", "TODO", assignee, { now, verifiedAt: sixDays }))).toBe(false);
  });
  it("any open task can be cancelled by the assigner or a manager in scope, not the assignee", () => {
    for (const from of ["TODO", "IN_PROGRESS", "BLOCKED"] as TaskStatusKey[]) {
      expect(ok(checkTransition(from, "CANCELLED", assigner, { now }))).toBe(true);
      expect(ok(checkTransition(from, "CANCELLED", manager, { now }))).toBe(true);
      expect(ok(checkTransition(from, "CANCELLED", assignee, { now }))).toBe(false);
    }
    expect(ok(checkTransition("DONE", "CANCELLED", assigner, { now }))).toBe(false);
  });
  it("restore a cancelled task within 7 days by whoever cancelled it", () => {
    const canceller = { ...stranger, isCanceller: true };
    expect(ok(checkTransition("CANCELLED", "IN_PROGRESS", canceller, { now, cancelledAt: new Date(now.getTime() - 6 * 86400_000) }))).toBe(true);
    expect(ok(checkTransition("CANCELLED", "TODO", canceller, { now, cancelledAt: new Date(now.getTime() - 8 * 86400_000) }))).toBe(false);
    expect(ok(checkTransition("CANCELLED", "TODO", assignee, { now, cancelledAt: now }))).toBe(false);
    expect(ok(checkTransition("CANCELLED", "TODO", manager, { now, cancelledAt: now }))).toBe(true);
  });
});

describe("resolvePeriod / previousPeriod (IST boundaries)", () => {
  // 01:30 IST on Friday 11 Dec = still Thursday in UTC.
  const now = new Date("2026-12-10T20:00:00Z");
  it("today starts at 00:00 IST and ends (exclusive) at the next 00:00 IST", () => {
    const p = resolvePeriod("today", now);
    expect([p.fromKey, p.toKey]).toEqual(["2026-12-11", "2026-12-11"]);
    expect(p.start.toISOString()).toBe("2026-12-10T18:30:00.000Z");
    expect(p.end.toISOString()).toBe("2026-12-11T18:30:00.000Z");
  });
  it("named periods", () => {
    const k = (key: Parameters<typeof resolvePeriod>[0]) => {
      const p = resolvePeriod(key, now);
      return [p.fromKey, p.toKey];
    };
    expect(k("yesterday")).toEqual(["2026-12-10", "2026-12-10"]);
    expect(k("this_week")).toEqual(["2026-12-07", "2026-12-13"]);
    expect(k("last_week")).toEqual(["2026-11-30", "2026-12-06"]);
    expect(k("this_month")).toEqual(["2026-12-01", "2026-12-31"]);
    expect(k("last_month")).toEqual(["2026-11-01", "2026-11-30"]);
    expect(resolvePeriod("last_month", new Date("2026-03-10T05:00:00Z")).fromKey).toBe("2026-02-01");
    expect(resolvePeriod("last_month", new Date("2026-03-10T05:00:00Z")).toKey).toBe("2026-02-28");
    expect(resolvePeriod("last_month", new Date("2026-01-10T05:00:00Z")).fromKey).toBe("2025-12-01");
  });
  it("custom swaps reversed dates and caps at 366 days", () => {
    const p = resolvePeriod("custom", now, { from: "2026-12-10", to: "2026-12-01" });
    expect([p.fromKey, p.toKey]).toEqual(["2026-12-01", "2026-12-10"]);
    const long = resolvePeriod("custom", now, { from: "2025-01-01", to: "2026-12-31" });
    expect(long.toKey).toBe(addDaysKey("2025-01-01", 365));
    expect(() => resolvePeriod("custom", now)).toThrow();
  });
  it("previous period has the same length and ends the day before", () => {
    const w = previousPeriod(resolvePeriod("this_week", now));
    expect([w.fromKey, w.toKey]).toEqual(["2026-11-30", "2026-12-06"]);
    const d = previousPeriod(resolvePeriod("today", now));
    expect([d.fromKey, d.toKey]).toEqual(["2026-12-10", "2026-12-10"]);
    expect(d.end.toISOString()).toBe(resolvePeriod("today", now).start.toISOString());
    const m = previousPeriod(resolvePeriod("this_month", now)); // 31 days back from 1 Dec
    expect([m.fromKey, m.toKey]).toEqual(["2026-10-31", "2026-11-30"]);
  });
});

describe("computeMetrics (spec §7.8)", () => {
  // Period: Thursday 10 Dec 2026. As at 20:00 IST the same evening.
  const period = resolvePeriod("custom", THU_1030, { from: "2026-12-10", to: "2026-12-10" });
  const now = istAt("2026-12-10", "20:00");
  let n = 0;
  const t = (p: Partial<MetricTask> & { status: TaskStatusKey; originalDueAt: Date | null }): MetricTask => ({
    id: `t${++n}`,
    dueAt: p.originalDueAt,
    doneAt: null,
    ...p,
  });
  const at = (key: string, hhmm: string) => istAt(key, hhmm);

  const tasks: MetricTask[] = [
    t({ status: "DONE", originalDueAt: at("2026-12-10", "18:30"), doneAt: at("2026-12-10", "17:00") }), // a: on time
    t({ status: "DONE", originalDueAt: at("2026-12-10", "12:00"), doneAt: at("2026-12-10", "15:00") }), // b: 3 h late
    t({ status: "TODO", originalDueAt: at("2026-12-10", "18:30") }), // c: open, overdue
    t({ status: "IN_PROGRESS", originalDueAt: at("2026-12-10", "21:00") }), // d: open, not yet due
    t({ status: "BLOCKED", originalDueAt: at("2026-12-08", "18:30"), dueAt: at("2026-12-10", "22:00") }), // e: older, carried to tonight
    t({ status: "DONE", originalDueAt: at("2026-12-09", "18:30"), dueAt: at("2026-12-11", "18:30"), doneAt: at("2026-12-10", "11:00") }), // f: due outside, done in P
    t({ status: "TODO", originalDueAt: at("2026-12-10", "18:30"), isPrivate: true }), // g: personal
    t({ status: "CANCELLED", originalDueAt: at("2026-12-10", "18:30"), cancelReason: "NOT_NEEDED" }), // h
    t({ status: "CANCELLED", originalDueAt: at("2026-12-10", "18:30"), cancelReason: "MISSED" }), // i: missed occurrence
    t({ status: "TODO", originalDueAt: at("2026-12-12", "18:30") }), // j: upcoming
    t({ status: "VERIFIED", originalDueAt: at("2026-12-10", "18:30"), doneAt: at("2026-12-10", "18:00"), verifiedAt: at("2026-12-10", "19:00") }), // k
  ];
  const m = computeMetrics(tasks, period, now);

  it("assigned = due in period, cancelled-missed included, personal and other cancelled excluded", () => {
    expect(m.assigned).toBe(6); // a b c d i k
    expect(m.done).toBe(3); // a b k
    expect(m.open).toBe(3); // c d i
    expect(m.assigned).toBe(m.done + m.open);
  });
  it("pending = open + older overdue, but a missed occurrence is no longer pending", () => {
    expect(m.olderOverdue).toBe(1); // e
    expect(m.pending).toBe(3); // c d e
    expect(m.upcoming).toBe(1); // j is never pending
  });
  it("overdue uses the current due time against 'as at'", () => {
    expect(m.overdue).toBe(1); // c; e was carried to 22:00 and d is due 21:00
    expect(m.blocked).toBe(1);
    expect(m.inProgress).toBe(1);
  });
  it("on-time % = done on time / done; completion = done / assigned; delay over late ones", () => {
    expect(m.doneOnTime).toBe(2);
    expect(m.onTimePct).toBe(67);
    expect(m.completionPct).toBe(50);
    expect(m.avgDelayHours).toBe(3);
    expect(formatDelay(m.avgDelayHours)).toBe("3h");
    expect(formatDelay(30)).toBe("1.3 days");
    expect(formatDelay(null)).toBe("—");
  });
  it("also completed = done in P but due outside P, not added to Done", () => {
    expect(m.alsoCompleted).toBe(1);
    expect(m.verified).toBe(1);
    expect(m.verifiedPct).toBe(33);
  });
  it("countsInKpis: personal never, cancelled only when Missed", () => {
    expect(countsInKpis({ status: "TODO", isPrivate: true })).toBe(false);
    expect(countsInKpis({ status: "CANCELLED", cancelReason: "DUPLICATE" })).toBe(false);
    expect(countsInKpis({ status: "CANCELLED", cancelReason: "MISSED" })).toBe(true);
    expect(countsInKpis({ status: "DONE" })).toBe(true);
  });
  it("a past period is measured as at its end: done the next day counts as not done (and overdue)", () => {
    const wed = resolvePeriod("custom", THU_1030, { from: "2026-12-09", to: "2026-12-09" });
    const x = computeMetrics([t({ status: "DONE", originalDueAt: at("2026-12-09", "18:30"), doneAt: at("2026-12-10", "10:00") })], wed, now);
    expect(x).toMatchObject({ assigned: 1, done: 0, open: 1, pending: 1, overdue: 1, onTimePct: null, completionPct: 0 });
    // The same task in Thursday's period is an "also completed" line.
    expect(computeMetrics([t({ status: "DONE", originalDueAt: at("2026-12-09", "18:30"), doneAt: at("2026-12-10", "10:00") })], period, now).alsoCompleted).toBe(1);
  });
  it("carry forward never moves a task out of the period it was first due in", () => {
    const carried = t({ status: "IN_PROGRESS", originalDueAt: at("2026-12-09", "18:30"), dueAt: at("2026-12-11", "18:30") });
    const wed = resolvePeriod("custom", THU_1030, { from: "2026-12-09", to: "2026-12-09" });
    expect(computeMetrics([carried], wed, now)).toMatchObject({ assigned: 1, open: 1, pending: 1, overdue: 0 });
    expect(computeMetrics([carried], period, now)).toMatchObject({ assigned: 0, olderOverdue: 1, pending: 1, overdue: 0 });
    // Done tomorrow: done late against the original due.
    const doneLate = { ...carried, status: "DONE" as const, doneAt: at("2026-12-11", "12:00") };
    const fri = istAt("2026-12-11", "20:00");
    const w = computeMetrics([doneLate], wed, fri);
    expect(w).toMatchObject({ assigned: 1, done: 0 }); // as at end of Wednesday it wasn't done
    const both = computeMetrics([doneLate], resolvePeriod("custom", THU_1030, { from: "2026-12-09", to: "2026-12-11" }), fri);
    expect(both).toMatchObject({ assigned: 1, done: 1, doneOnTime: 0, onTimePct: 0 });
    expect(both.avgDelayHours).toBe(41.5);
  });
  it("tasks due on the assignee's leave can be left out of on-time %", () => {
    const list = [
      t({ status: "DONE", originalDueAt: at("2026-12-10", "18:30"), doneAt: at("2026-12-11", "10:00"), onLeaveOnDue: true }),
      t({ status: "DONE", originalDueAt: at("2026-12-10", "18:30"), doneAt: at("2026-12-10", "10:00") }),
    ];
    const fri = istAt("2026-12-11", "20:00");
    const p2 = resolvePeriod("custom", THU_1030, { from: "2026-12-10", to: "2026-12-11" });
    expect(computeMetrics(list, p2, fri).onTimePct).toBe(50);
    expect(computeMetrics(list, p2, fri, { excludeLeaveFromOnTime: true }).onTimePct).toBe(100);
  });
  it("tasks without any due are ignored; empty input gives nulls", () => {
    expect(computeMetrics([t({ status: "TODO", originalDueAt: null })], period, now).assigned).toBe(0);
    const e = computeMetrics([], period, now);
    expect(e).toMatchObject({ assigned: 0, pending: 0, onTimePct: null, completionPct: null, avgDelayHours: null });
  });
});

describe("summaryHeadline and trend", () => {
  const base: Metrics = { assigned: 0, done: 0, open: 0, olderOverdue: 0, pending: 0, overdue: 0, blocked: 0, inProgress: 0, doneOnTime: 0, onTimePct: null, completionPct: null, avgDelayHours: null, alsoCompleted: 0, verified: 0, verifiedPct: null, upcoming: 0 };
  it("matches the spec's example line", () => {
    expect(summaryHeadline({ ...base, assigned: 14, done: 9, pending: 5, overdue: 2, blocked: 1, onTimePct: 78 })).toBe("Today: 14 tasks · 9 done · 5 pending (2 overdue) · 1 blocked. On time 78%.");
  });
  it("says all clear when nothing was due or pending", () => {
    expect(summaryHeadline(base)).toBe("Today: all clear. Nothing was due and nothing is pending.");
    expect(summaryHeadline(base, "Wed, 09 Dec")).toMatch(/^Wed, 09 Dec: all clear/);
  });
  it("singular task, no overdue or blocked, no on-time when nothing is done", () => {
    expect(summaryHeadline({ ...base, assigned: 1, pending: 1 })).toBe("Today: 1 task · 0 done · 1 pending.");
    expect(summaryHeadline({ ...base, assigned: 0, pending: 2, overdue: 2 }, "Yesterday")).toBe("Yesterday: 0 tasks · 0 done · 2 pending (2 overdue).");
  });
  it("trend arrow needs 3 points of change", () => {
    expect(trend(80, 77)).toBe("up");
    expect(trend(80, 78)).toBe("flat");
    expect(trend(70, 73)).toBe("down");
    expect(trend(null, 50)).toBeNull();
  });
});

describe("occursOn (recurrence, spec §7.3)", () => {
  it("daily with interval, start and end dates, and pause", () => {
    const r = { frequency: "DAILY" as const, interval: 2, byWeekdays: [], byMonthDay: null, startDate: "2026-12-01" };
    expect(occursOn(r, "2026-12-01")).toBe(true);
    expect(occursOn(r, "2026-12-02")).toBe(false);
    expect(occursOn(r, "2026-12-03")).toBe(true);
    expect(occursOn(r, "2026-11-29")).toBe(false);
    expect(occursOn({ ...r, endDate: "2026-12-04" }, "2026-12-05")).toBe(false);
    expect(occursOn({ ...r, pausedAt: new Date() }, "2026-12-03")).toBe(false);
    expect(occursOn({ ...r, interval: 0 }, "2026-12-02")).toBe(true); // interval < 1 means every day
  });
  it("weekly on picked weekdays, every other week", () => {
    const r = { frequency: "WEEKLY" as const, interval: 2, byWeekdays: [1, 3], byMonthDay: null, startDate: "2026-12-07" };
    expect(occursOn(r, "2026-12-07")).toBe(true); // Mon
    expect(occursOn(r, "2026-12-09")).toBe(true); // Wed
    expect(occursOn(r, "2026-12-10")).toBe(false); // Thu
    expect(occursOn(r, "2026-12-14")).toBe(false); // Mon, off week
    expect(occursOn(r, "2026-12-21")).toBe(true);
    // No weekdays picked: the start date's weekday.
    expect(occursOn({ ...r, interval: 1, byWeekdays: [], startDate: "2026-12-10" }, "2026-12-17")).toBe(true);
    expect(occursOn({ ...r, interval: 1, byWeekdays: [], startDate: "2026-12-10" }, "2026-12-16")).toBe(false);
  });
  it("monthly on a day, clamped to short months, with interval", () => {
    const r = { frequency: "MONTHLY" as const, interval: 1, byWeekdays: [], byMonthDay: 31, startDate: "2026-10-31" };
    expect(occursOn(r, "2026-11-30")).toBe(true);
    expect(occursOn(r, "2026-11-29")).toBe(false);
    expect(occursOn(r, "2026-12-31")).toBe(true);
    expect(occursOn(r, "2027-02-28")).toBe(true);
    const every2 = { ...r, interval: 2 };
    expect(occursOn(every2, "2026-11-30")).toBe(false);
    expect(occursOn(every2, "2026-12-31")).toBe(true);
    expect(occursOn(every2, "2027-02-28")).toBe(true);
    expect(occursOn({ ...r, byMonthDay: null, startDate: "2026-12-05" }, "2027-01-05")).toBe(true);
  });
  it("describes rules in plain words", () => {
    expect(describeRecurrence({ frequency: "DAILY", interval: 1, byWeekdays: [], byMonthDay: null })).toBe("Daily");
    expect(describeRecurrence({ frequency: "WEEKLY", interval: 1, byWeekdays: [5, 1, 2, 3, 4], byMonthDay: null })).toBe("Weekly on weekdays");
    expect(describeRecurrence({ frequency: "WEEKLY", interval: 2, byWeekdays: [1, 3], byMonthDay: null })).toBe("Every 2 weeks on Mon, Wed");
    expect(describeRecurrence({ frequency: "MONTHLY", interval: 1, byWeekdays: [], byMonthDay: 5 })).toBe("Monthly on day 5");
  });
});

describe("hours (spec §8.1–8.2)", () => {
  it("parseHours reads decimals, h:mm, minutes and hours", () => {
    expect(parseHours("1.5")).toBe(90);
    expect(parseHours("1:30")).toBe(90);
    expect(parseHours(" 90m ")).toBe(90);
    expect(parseHours("2h")).toBe(120);
    expect(parseHours("2h 30m")).toBe(150);
    expect(parseHours("0.25")).toBe(15);
    expect(parseHours("8")).toBe(480);
    expect(parseHours("1:75")).toBeNull();
    expect(parseHours("")).toBeNull();
    expect(parseHours("two hours")).toBeNull();
    expect(parseHours("-1")).toBeNull();
  });
  it("formatMinutes", () => {
    expect(formatMinutes(497)).toBe("8h 17m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(30)).toBe("30m");
    expect(formatMinutes(0)).toBe("0h");
    expect(formatMinutes(null)).toBe("—");
  });
  it("validateEntry enforces minimum, no future, leave, 24 h and half-day caps", () => {
    const base = { minutes: 60, workDate: "2026-12-10", today: "2026-12-10", dayTotalOtherMinutes: 0 };
    expect(validateEntry(base)).toEqual({ ok: true });
    expect(validateEntry({ ...base, minutes: 10 }).ok).toBe(false);
    expect(validateEntry({ ...base, minutes: 15 }).ok).toBe(true);
    expect(validateEntry({ ...base, workDate: "2026-12-11" })).toEqual({ ok: false, reason: "You can't log time for a future date." });
    expect(validateEntry({ ...base, onFullLeave: true }).ok).toBe(false);
    expect(validateEntry({ ...base, dayTotalOtherMinutes: 1400, minutes: 40 })).toEqual({ ok: true });
    expect(validateEntry({ ...base, dayTotalOtherMinutes: 1400, minutes: 45 }).ok).toBe(false);
    const half = validateEntry({ ...base, dayTotalOtherMinutes: 200, minutes: 60, halfDayCapMinutes: 240 });
    expect(half.ok).toBe(false);
    if (!half.ok) expect(half.reason).toBe("Half-day leave: at most 4h that day.");
    expect(validateEntry({ ...base, minutes: Number.NaN }).ok).toBe(false);
  });
  it("gapFlag: amber more than 60 min below device, red more than 15 min above", () => {
    expect(gapFlag(480, 540)).toBe("ok"); // exactly 60 below
    expect(gapFlag(479, 540)).toBe("amber");
    expect(gapFlag(555, 540)).toBe("ok"); // exactly 15 above
    expect(gapFlag(556, 540)).toBe("red");
    expect(gapFlag(300, null)).toBe("none");
    expect(gapFlag(300, 540, { incomplete: true })).toBe("incomplete");
    expect(gapFlag(400, 540, { amberGapMinutes: 150 })).toBe("ok");
    expect(gapFlag(560, 540, { redOverMinutes: 30 })).toBe("ok");
  });
  it("only draft, returned or withdrawn timesheets are editable", () => {
    expect(isTimesheetEditable("DRAFT")).toBe(true);
    expect(isTimesheetEditable("RETURNED")).toBe(true);
    expect(isTimesheetEditable("WITHDRAWN")).toBe(true);
    expect(isTimesheetEditable("SUBMITTED")).toBe(false);
    expect(isTimesheetEditable("APPROVED")).toBe(false);
  });
});
