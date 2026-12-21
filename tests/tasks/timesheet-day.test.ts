// Visual day timeline: the pure layout helpers, and start times on entries
// (fit the day, no overlaps, grid edits keep the hours) against hrms_test.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { TaskError } from "@/lib/services/tasks/tasks";
import { blockClash, saveEntry, weekView } from "@/lib/services/tasks/timesheets";
import { clockLabel, firstFreeStart, hhmmToMinutes, shiftGaps, shiftMinutes, visibleWindow } from "@/components/tasks/timesheet-day-core";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

describe("day timeline helpers", () => {
  it("reads and prints times", () => {
    expect(hhmmToMinutes("08:49")).toBe(529);
    expect(hhmmToMinutes(null)).toBeNull();
    expect(clockLabel(529)).toBe("8:49 am");
    expect(clockLabel(18 * 60)).toBe("6:00 pm");
    expect(clockLabel(12 * 60)).toBe("12:00 pm");
    expect(clockLabel(0)).toBe("12:00 am");
  });

  it("takes the shift, and cuts a night shift at midnight", () => {
    expect(shiftMinutes({ start: "09:00", end: "18:00" })).toEqual({ start: 540, end: 1080 });
    expect(shiftMinutes({ start: "22:00", end: "06:00" })).toEqual({ start: 1320, end: 1440 });
  });

  it("finds the parts of the shift not logged yet", () => {
    const shift = { start: 540, end: 1080 }; // 9 to 6
    expect(shiftGaps(shift, [])).toEqual([{ start: 540, end: 1080 }]);
    const blocks = [
      { startMinute: 540, minutes: 180 }, // 9–12
      { startMinute: 780, minutes: 120 }, // 1–3
      { startMinute: null, minutes: 60 }, // hours only, not on the day
    ];
    expect(shiftGaps(shift, blocks)).toEqual([
      { start: 720, end: 780 },
      { start: 900, end: 1080 },
    ]);
    // A block that starts early and runs into the shift, and one after it.
    expect(shiftGaps(shift, [{ startMinute: 480, minutes: 120 }, { startMinute: 1080, minutes: 60 }])).toEqual([{ start: 600, end: 1080 }]);
    expect(shiftGaps(shift, [{ startMinute: 540, minutes: 540 }])).toEqual([]);
  });

  it("shows the shift with an hour either side, widened for punches and blocks", () => {
    expect(visibleWindow({ firstIn: null, lastOut: null }, [], { start: 540, end: 1080 })).toEqual({ from: 480, to: 1140 });
    expect(visibleWindow({ firstIn: "06:40", lastOut: "20:10" }, [], { start: 540, end: 1080 })).toEqual({ from: 360, to: 1260 });
    expect(visibleWindow({ firstIn: null, lastOut: null }, [{ startMinute: 1290, minutes: 60 }], { start: 540, end: 1080 })).toEqual({ from: 480, to: 1380 });
  });

  it("finds the first free slot between blocks", () => {
    const blocks = [{ startMinute: 540, minutes: 60 }, { startMinute: 660, minutes: 60 }];
    expect(firstFreeStart(blocks, 60, 540)).toBe(600);
    expect(firstFreeStart(blocks, 90, 540)).toBe(720);
    expect(firstFreeStart([{ startMinute: 0, minutes: 1440 }], 15, 0)).toBeNull();
  });

  it("spots overlapping blocks (touching is fine)", () => {
    const others = [{ startMinute: 540, minutes: 60 }, { startMinute: null, minutes: 300 }];
    expect(blockClash(600, 60, others)).toBe(false);
    expect(blockClash(480, 60, others)).toBe(false);
    expect(blockClash(570, 15, others)).toBe(true);
    expect(blockClash(480, 120, others)).toBe(true);
  });
});

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-09T05:30:00Z"); // Wed 09 Dec 2026 11:00 IST
const DAY = "2026-12-08";
let t: TestTenant;
let ctx: AppContext;

async function taskError(fn: () => Promise<unknown>): Promise<TaskError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof TaskError) return e;
    throw e;
  }
  throw new Error("expected a TaskError");
}

describe("start times on entries (database)", () => {
  beforeAll(async () => {
    t = await createTenant(`Timesheet Day Test ${uniq}`);
    const u: User = await createUser(t, { name: "Day worker", email: `day-${uniq}@example.test`, withEmployee: true, managerId: null, roles: [] });
    const { token } = await createSession(u, { channel: "API" });
    ctx = (await buildContext(token))!;
  });

  afterAll(async () => {
    if (!t) return;
    const id = t.tenant.id;
    await prisma.session.deleteMany({ where: { user: { tenantId: id } } });
    await prisma.auditLog?.deleteMany?.({ where: { tenantId: id } }).catch(() => undefined);
    await prisma.timesheetEntry.deleteMany({ where: { tenantId: id } });
    await prisma.timesheet.deleteMany({ where: { tenantId: id } });
    await prisma.userRole.deleteMany({ where: { tenantId: id } });
    await prisma.user.deleteMany({ where: { tenantId: id } });
    await prisma.employee.deleteMany({ where: { tenantId: id } });
    await prisma.tenant.delete({ where: { id } }).catch(() => undefined);
  });

  it("saves blocks with a start, refuses overlaps and blocks past midnight", async () => {
    const a = await saveEntry(ctx, { workDate: DAY, minutes: 180, startMinute: 540, note: "Shuttering" }, NOW);
    expect(a.startMinute).toBe(540);
    await saveEntry(ctx, { workDate: DAY, minutes: 60, startMinute: 720, note: "Lunch break cleanup" }, NOW);
    const clash = await taskError(() => saveEntry(ctx, { workDate: DAY, minutes: 60, startMinute: 660, note: "Rebar" }, NOW));
    expect(clash.status).toBe(400);
    expect(clash.message).toMatch(/overlaps/);
    const late = await taskError(() => saveEntry(ctx, { workDate: DAY, minutes: 60, startMinute: 1410, note: "Night" }, NOW));
    expect(late.message).toMatch(/midnight/);
    // Moving a block onto its own old time is not a clash with itself.
    expect((await saveEntry(ctx, { id: a.id, workDate: DAY, minutes: 150, startMinute: 570, note: "Shuttering" }, NOW)).startMinute).toBe(570);

    const v = await weekView(ctx, { dateKey: DAY, now: NOW });
    expect(v.shift).toEqual({ start: "09:00", end: "18:00", assigned: false });
    expect(v.entries.map((e) => e.startMinute).sort()).toEqual([570, 720]);
  });

  it("hours changed in the week grid keep the start if it still fits, and drop it if it would overlap", async () => {
    const b = await saveEntry(ctx, { workDate: DAY, minutes: 60, startMinute: 900, note: "Curing" }, NOW);
    expect((await saveEntry(ctx, { id: b.id, workDate: DAY, minutes: 90, note: "Curing" }, NOW)).startMinute).toBe(900);
    // Grow the 9:30 block so it would run into the 12:00 one: hours saved, time of day dropped.
    const first = (await prisma.timesheetEntry.findFirstOrThrow({ where: { tenantId: t.tenant.id, startMinute: 570 } })).id;
    const grown = await saveEntry(ctx, { id: first, workDate: DAY, minutes: 240, note: "Shuttering" }, NOW);
    expect(grown.minutes).toBe(240);
    expect(grown.startMinute).toBeNull();
  });
});
