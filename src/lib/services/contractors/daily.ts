// Contract labour on site, day by day:
//  - syncMachinePunches(): punches from the site's attendance machine, under a contract
//    worker's machine code, fill that day in the muster (P, or H for a short day). The
//    machine only fills empty days and days it filled before; a person's mark wins.
//  - siteDay(): who is on each site today (or another day), with the counts, for the
//    contract labour page and the phone app.
//  - markSiteDay(): a site supervisor marks P / H / A for one day from the phone.
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, NO_ACCESS, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { canManageContractors, contractorAccess, isSiteSupervisor, siteScope, todayIST } from "./index";
import { daysInMonth } from "./wages";

const DAY_MS = 86_400_000;
/** A machine day shorter than this (first to last punch) counts as a half day. */
export const HALF_DAY_UNDER_MINUTES = 4 * 60;
const LOOKBACK_DAYS = 2;
const MARK_BACK_DAYS = 35;

const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00.000Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const fromKey = (k: string) => new Date(`${k}T00:00:00.000Z`);
const isoOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** P for a day with one punch or a full span, H for two or more punches less than 4 hours apart. */
export function machineMark(punches: Date[]): "P" | "H" | null {
  if (!punches.length) return null;
  if (punches.length === 1) return "P";
  const t = punches.map((d) => d.getTime());
  const span = (Math.max(...t) - Math.min(...t)) / 60_000;
  return span < HALF_DAY_UNDER_MINUTES ? "H" : "P";
}

/** Inside the worker's time with us? */
const inWindow = (w: { startDate: Date; endDate: Date | null }, date: string) => isoOf(w.startDate)! <= date && (!w.endDate || isoOf(w.endDate)! >= date);

/**
 * Puts machine punches of contract workers into the muster. Runs every few minutes from
 * the jobs tick over the last two days, so a late download still lands.
 */
export async function syncMachinePunches(now = new Date()): Promise<{ marked: number }> {
  const today = todayIST(now);
  const from = addDays(today, -LOOKBACK_DAYS);
  const workers = await prisma.contractWorker.findMany({
    where: { machineCode: { not: null }, startDate: { lte: fromKey(today) }, OR: [{ endDate: null }, { endDate: { gte: fromKey(from) } }] },
    select: { id: true, tenantId: true, contractorId: true, machineCode: true, startDate: true, endDate: true },
  });
  if (!workers.length) return { marked: 0 };
  let marked = 0;
  const byTenant = new Map<string, typeof workers>();
  for (const w of workers) byTenant.set(w.tenantId, [...(byTenant.get(w.tenantId) ?? []), w]);
  for (const [T, list] of byTenant) {
    const byCode = new Map(list.map((w) => [w.machineCode!, w]));
    const punches = await prisma.rawPunch.findMany({
      where: { tenantId: T, ebioCode: { in: [...byCode.keys()] }, source: { not: "MOBILE" }, isIllegal: false, punchLocal: { gte: fromKey(from), lt: fromKey(addDays(today, 1)) } },
      select: { ebioCode: true, punchLocal: true },
    });
    // worker → date → punch times
    const seen = new Map<string, Map<string, Date[]>>();
    for (const p of punches) {
      const w = byCode.get(p.ebioCode!);
      if (!w) continue;
      const date = p.punchLocal.toISOString().slice(0, 10);
      if (!inWindow(w, date)) continue;
      const m = seen.get(w.id) ?? new Map<string, Date[]>();
      m.set(date, [...(m.get(date) ?? []), p.punchLocal]);
      seen.set(w.id, m);
    }
    const verified = new Set(
      (await prisma.contractWageSheet.findMany({ where: { tenantId: T, status: "VERIFIED", month: { in: [...new Set([from.slice(0, 7), today.slice(0, 7)])] } }, select: { contractorId: true, month: true } })).map((s) => `${s.contractorId}:${s.month}`),
    );
    for (const w of list) {
      const dates = seen.get(w.id);
      if (!dates) continue;
      const months = new Map<string, [number, "P" | "H"][]>();
      for (const [date, times] of dates) {
        const mark = machineMark(times);
        if (!mark || verified.has(`${w.contractorId}:${date.slice(0, 7)}`)) continue;
        months.set(date.slice(0, 7), [...(months.get(date.slice(0, 7)) ?? []), [Number(date.slice(8)), mark]]);
      }
      for (const [month, marks] of months) {
        const n = daysInMonth(month);
        const row = await prisma.contractAttendance.findUnique({ where: { workerId_month: { workerId: w.id, month } } });
        const days = Array.from({ length: n }, (_, i) => row?.days[i] ?? "");
        const machine = new Set(row?.machineDays ?? []);
        let changed = false;
        for (const [d, mark] of marks) {
          const cur = days[d - 1];
          if (cur !== "" && !machine.has(d)) continue; // someone marked this day: leave it
          if (cur !== mark) {
            days[d - 1] = mark;
            changed = true;
            marked++;
          }
          if (!machine.has(d)) {
            machine.add(d);
            changed = true;
          }
        }
        if (!changed) continue;
        const machineDays = [...machine].sort((a, b) => a - b);
        await prisma.contractAttendance.upsert({
          where: { workerId_month: { workerId: w.id, month } },
          create: { tenantId: T, workerId: w.id, month, days, machineDays },
          update: { days, machineDays },
        });
      }
    }
  }
  return { marked };
}

// ─── One day on site ────────────────────────────────────────────────────────

export type DayMark = "P" | "H" | "A" | "W" | "";
export type SiteDayWorker = { id: string; code: string; name: string; contractor: string; trade: string | null; mark: DayMark; fromMachine: boolean };
export type SiteDayCounts = { present: number; half: number; absent: number; off: number; unmarked: number; total: number };
export type SiteDay = { id: string | null; name: string; code: string | null; counts: SiteDayCounts; workers: SiteDayWorker[] };
export type SiteDayView = { date: string; today: string; canMark: boolean; locked: boolean; sites: SiteDay[]; counts: SiteDayCounts };

const zero = (): SiteDayCounts => ({ present: 0, half: 0, absent: 0, off: 0, unmarked: 0, total: 0 });
function count(c: SiteDayCounts, mark: DayMark) {
  c.total++;
  if (mark === "P") c.present++;
  else if (mark === "H") c.half++;
  else if (mark === "A") c.absent++;
  else if (mark === "W") c.off++;
  else c.unmarked++;
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

/** Contract workers on each site for one day, with their marks. */
export async function siteDay(ctx: AppContext, date?: string | null, now = new Date()): Promise<Result<SiteDayView>> {
  const access = contractorAccess(ctx);
  if (!access.view && !access.muster) return fail(403, NO_ACCESS);
  const today = todayIST(now);
  const day = date || today;
  const d = parse(dateSchema, day);
  if (!d.ok) return d;
  if (day > today) return fail(400, "Pick today or an earlier day.", { date: ["Pick today or an earlier day"] });
  const T = ctx.tenant.id;
  const scope = await siteScope(ctx);
  const month = day.slice(0, 7);
  const idx = Number(day.slice(8)) - 1;
  const workers = await prisma.contractWorker.findMany({
    where: {
      tenantId: T,
      startDate: { lte: fromKey(day) },
      OR: [{ endDate: null }, { endDate: { gte: fromKey(day) } }],
      contractor: { status: "ACTIVE" },
      ...(scope ? { projectId: { in: [...scope] } } : {}),
    },
    select: { id: true, code: true, fullName: true, trade: true, projectId: true, contractor: { select: { name: true } }, attendance: { where: { month }, select: { days: true, machineDays: true } } },
    orderBy: [{ fullName: "asc" }],
  });
  const projects = await prisma.project.findMany({ where: { tenantId: T, ...(scope ? { id: { in: [...scope] } } : {}) }, select: { id: true, code: true, name: true } });
  const sites = new Map<string, SiteDay>();
  for (const p of projects) sites.set(p.id, { id: p.id, name: p.name, code: p.code, counts: zero(), workers: [] });
  const all = zero();
  for (const w of workers) {
    const k = w.projectId ?? "";
    if (!sites.has(k)) sites.set(k, { id: null, name: "No site set", code: null, counts: zero(), workers: [] });
    const a = w.attendance[0];
    const mark = ((a?.days[idx] ?? "") as DayMark) || "";
    const s = sites.get(k)!;
    s.workers.push({ id: w.id, code: w.code, name: w.fullName, contractor: w.contractor.name, trade: w.trade, mark, fromMachine: !!a?.machineDays.includes(idx + 1) });
    count(s.counts, mark);
    count(all, mark);
  }
  const locked = !!(await prisma.contractWageSheet.findFirst({ where: { tenantId: T, month, status: "VERIFIED", contractor: { workers: { some: { id: { in: workers.map((w) => w.id) } } } } }, select: { id: true } }));
  const list = [...sites.values()].filter((s) => s.workers.length).sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : a.name.localeCompare(b.name)));
  const canMark = (canManageContractors(ctx) || isSiteSupervisor(ctx)) && day >= addDays(today, -MARK_BACK_DAYS);
  return ok({ date: day, today, canMark, locked, sites: list, counts: all });
}

const markSchema = z.object({
  date: dateSchema,
  marks: z
    .array(z.object({ workerId: z.string().min(1), mark: z.enum(["P", "H", "A", "W", ""]) }))
    .min(1, "Mark at least one worker")
    .max(1000),
});
export type MarkSiteDayInput = z.input<typeof markSchema>;

/** A supervisor's marks for one day. Skips workers off their sites or outside their dates. */
export async function markSiteDay(ctx: AppContext, input: unknown, now = new Date()): Promise<Result<{ saved: number; skipped: number }>> {
  if (!canManageContractors(ctx) && !isSiteSupervisor(ctx)) return fail(403, NO_ACCESS);
  const p = parse(markSchema, input);
  if (!p.ok) return p;
  const { date, marks } = p.data;
  const today = todayIST(now);
  if (date > today) return fail(400, "You can't mark a day that hasn't come yet.", { date: ["Pick today or an earlier day"] });
  if (date < addDays(today, -MARK_BACK_DAYS)) return fail(400, `You can mark the last ${MARK_BACK_DAYS} days here. For older days, use the monthly muster.`, { date: ["Too far back"] });
  const T = ctx.tenant.id;
  const scope = await siteScope(ctx);
  const month = date.slice(0, 7);
  const d = Number(date.slice(8));
  const workers = new Map(
    (
      await prisma.contractWorker.findMany({
        where: { tenantId: T, id: { in: [...new Set(marks.map((m) => m.workerId))] }, ...(scope ? { projectId: { in: [...scope] } } : {}) },
        select: { id: true, contractorId: true, startDate: true, endDate: true },
      })
    ).map((w) => [w.id, w]),
  );
  const verified = new Set(
    (await prisma.contractWageSheet.findMany({ where: { tenantId: T, month, status: "VERIFIED", contractorId: { in: [...new Set([...workers.values()].map((w) => w.contractorId))] } }, select: { contractorId: true } })).map((s) => s.contractorId),
  );
  const n = daysInMonth(month);
  let saved = 0;
  let skipped = 0;
  const changes: { workerId: string; from: string; to: string }[] = [];
  await prisma.$transaction(async (tx) => {
    for (const m of marks) {
      const w = workers.get(m.workerId);
      if (!w || !inWindow(w, date) || verified.has(w.contractorId)) {
        skipped++;
        continue;
      }
      const row = await tx.contractAttendance.findUnique({ where: { workerId_month: { workerId: w.id, month } } });
      const days = Array.from({ length: n }, (_, i) => row?.days[i] ?? "");
      const before = days[d - 1];
      days[d - 1] = m.mark;
      const machineDays = (row?.machineDays ?? []).filter((x) => x !== d);
      await tx.contractAttendance.upsert({
        where: { workerId_month: { workerId: w.id, month } },
        create: { tenantId: T, workerId: w.id, month, days, machineDays, updatedById: ctx.actor.userId },
        update: { days, machineDays, updatedById: ctx.actor.userId },
      });
      if (before !== m.mark) changes.push({ workerId: w.id, from: before, to: m.mark });
      saved++;
    }
  });
  if (changes.length) await writeAudit(ctx, "contract-muster.day", "ContractAttendance", date, { after: { date, changes } });
  if (!saved) return fail(409, verified.size ? "This month's wage sheet is verified. Ask HR to reopen it to change the muster." : "None of these workers are on your sites on that day.");
  return ok({ saved, skipped }, skipped ? `Saved ${saved}. ${skipped} couldn't be marked (not on your sites that day, or the month is verified).` : saved === 1 ? "Saved." : `Saved ${saved} workers.`);
}
