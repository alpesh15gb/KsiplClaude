// The scheduled-jobs tick: who may call it, what runs when, and the lock that
// stops two ticks (two servers, or a cron overlapping the built-in scheduler).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configuredJobsSecret, internalJobsKey, jobsCallAllowed } from "@/lib/jobs/keys";
import { runTick } from "@/lib/jobs/tick";
import { createTenant, prisma, resetDb } from "../helpers/db";

describe("jobs keys", () => {
  const saved = { a: process.env.JOBS_SECRET, b: process.env.ATTENDANCE_JOBS_SECRET };
  afterEach(() => {
    process.env.JOBS_SECRET = saved.a;
    process.env.ATTENDANCE_JOBS_SECRET = saved.b;
  });

  it("accepts the configured secret and refuses short, missing or wrong ones", () => {
    process.env.JOBS_SECRET = "";
    process.env.ATTENDANCE_JOBS_SECRET = "short";
    expect(configuredJobsSecret()).toBeNull();
    process.env.JOBS_SECRET = "x".repeat(32);
    expect(jobsCallAllowed(`Bearer ${"x".repeat(32)}`)).toBe(true);
    expect(jobsCallAllowed(`Bearer ${"y".repeat(32)}`)).toBe(false);
    expect(jobsCallAllowed(null)).toBe(false);
    expect(jobsCallAllowed("Bearer ")).toBe(false);
  });

  it("falls back to ATTENDANCE_JOBS_SECRET and also accepts the built-in scheduler's key", () => {
    process.env.JOBS_SECRET = "";
    process.env.ATTENDANCE_JOBS_SECRET = "a".repeat(30);
    expect(jobsCallAllowed(`Bearer ${"a".repeat(30)}`)).toBe(true);
    const key = internalJobsKey();
    expect(key).toHaveLength(64);
    expect(internalJobsKey()).toBe(key);
    expect(jobsCallAllowed(`Bearer ${key}`)).toBe(true);
  });

  it("accepts Vercel's CRON_SECRET on its own", () => {
    const savedCron = process.env.CRON_SECRET;
    try {
      process.env.JOBS_SECRET = "";
      process.env.ATTENDANCE_JOBS_SECRET = "";
      process.env.CRON_SECRET = "c".repeat(40);
      expect(jobsCallAllowed(`Bearer ${"c".repeat(40)}`)).toBe(true);
      process.env.CRON_SECRET = "short";
      expect(configuredJobsSecret()).toBeNull();
    } finally {
      process.env.CRON_SECRET = savedCron;
      if (savedCron === undefined) delete process.env.CRON_SECRET;
    }
  });
});

describe("runTick", () => {
  beforeEach(resetDb);

  it("runs the asked jobs and records the nightly close once per company", async () => {
    await createTenant();
    const r = await runTick({ only: ["attendance-recompute", "nightly"] });
    expect(r.locked).toBeUndefined();
    expect(r.ran.map((x) => x.job)).toEqual(["attendance-recompute", "nightly"]);
    expect(r.skipped.map((x) => x.job).sort()).toEqual(["approvals", "attendance-health", "contract-punches", "messages", "missed-punches", "tasks"]);
    const logs = await prisma.syncRunLog.findMany({ where: { kind: "NIGHTLY" } });
    expect(logs).toHaveLength(1);
    expect(logs[0].outcome).toBe("OK");
  });

  it("waits for 02:00 IST before the scheduled nightly close, then runs it only once that day", async () => {
    await createTenant();
    const before = await runTick({ now: new Date("2026-12-11T01:00:00+05:30") });
    expect(before.skipped.find((s) => s.job === "nightly")?.reason).toMatch(/after 02:00/);
    const after = await runTick({ now: new Date("2026-12-11T02:30:00+05:30") });
    expect(after.ran.map((x) => x.job)).toContain("nightly");
    await prisma.syncRunLog.updateMany({ where: { kind: "NIGHTLY" }, data: { startedAt: new Date("2026-12-11T02:30:00+05:30") } });
    const again = await runTick({ now: new Date("2026-12-11T03:00:00+05:30") });
    const n = again.ran.find((x) => x.job === "nightly")?.result as { companies: number };
    expect(n.companies).toBe(0);
  });

  it("lets only one tick run at a time", async () => {
    await createTenant();
    const [a, b] = await Promise.all([runTick({ only: ["nightly"] }), runTick({ only: ["nightly"] })]);
    expect([a.locked, b.locked].filter(Boolean)).toHaveLength(1);
  });
});
