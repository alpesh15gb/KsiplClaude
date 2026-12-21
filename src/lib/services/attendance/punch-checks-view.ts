// HR list of phone punches that were saved offline or look wrong (Attendance > Phone punch checks).
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ok, fail, NO_ACCESS, type Result } from "@/lib/services/org-common";
import { SUSPECT_FLAGS } from "@/lib/attendance/punch-checks";

export const CHECK_FILTERS = ["looks-wrong", "offline", "all"] as const;
export type CheckFilter = (typeof CHECK_FILTERS)[number];

export type PunchCheckRow = {
  id: string;
  employee: string;
  code: string;
  punchLocal: string;
  receivedAt: string;
  phoneTime: string | null;
  direction: string | null;
  flags: string[];
  reasons: string[];
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  status: "COUNTED" | "WAITING" | "APPROVED" | "REJECTED";
};

export async function listPunchChecks(ctx: AppContext, input: { filter?: string; days?: number }): Promise<Result<{ rows: PunchCheckRow[]; counts: Record<CheckFilter, number> }>> {
  if (!can(ctx.roles, "attendance.manage") && !can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const days = Math.min(Math.max(input.days ?? 30, 1), 90);
  const since = new Date(Date.now() - days * 86400_000);
  const filter: CheckFilter = (CHECK_FILTERS as readonly string[]).includes(input.filter ?? "") ? (input.filter as CheckFilter) : "looks-wrong";
  const wrong = [...SUSPECT_FLAGS, "MOCK_LOCATION"];
  const base = { tenantId: T, source: "MOBILE" as const, receivedAt: { gte: since } };
  const [cWrong, cOffline, cAll] = await Promise.all([
    prisma.rawPunch.count({ where: { ...base, flags: { hasSome: wrong } } }),
    prisma.rawPunch.count({ where: { ...base, flags: { has: "LATE_SYNC" } } }),
    prisma.rawPunch.count({ where: { ...base, flags: { hasSome: [...wrong, "LATE_SYNC"] } } }),
  ]);
  const raws = await prisma.rawPunch.findMany({
    where: { ...base, flags: filter === "looks-wrong" ? { hasSome: wrong } : filter === "offline" ? { has: "LATE_SYNC" } : { hasSome: [...wrong, "LATE_SYNC"] } },
    orderBy: { receivedAt: "desc" },
    take: 300,
    select: { id: true, employeeId: true, punchLocal: true, receivedAt: true, direction: true, flags: true, payload: true, gpsLat: true, gpsLng: true },
  });
  const ids = raws.map((r) => r.id);
  const details = ids.length ? await prisma.mobilePunchDetail.findMany({ where: { tenantId: T, rawPunchId: { in: ids } }, select: { rawPunchId: true, clientAt: true, accuracyM: true, approvalRequestId: true } }) : [];
  const detailBy = new Map(details.map((d) => [d.rawPunchId, d]));
  const apprIds = details.map((d) => d.approvalRequestId).filter((x): x is string => !!x);
  const apprs = apprIds.length ? await prisma.approvalRequest.findMany({ where: { tenantId: T, id: { in: apprIds } }, select: { id: true, status: true } }) : [];
  const apprBy = new Map(apprs.map((a) => [a.id, a.status]));
  const emps = await prisma.employee.findMany({ where: { tenantId: T, id: { in: [...new Set(raws.map((r) => r.employeeId).filter((x): x is string => !!x))] } }, select: { id: true, fullName: true, code: true } });
  const empBy = new Map(emps.map((e) => [e.id, e]));
  const rows: PunchCheckRow[] = raws.map((r) => {
    const d = detailBy.get(r.id);
    const p = (r.payload ?? {}) as { checks?: unknown; clientAt?: unknown };
    const a = d?.approvalRequestId ? apprBy.get(d.approvalRequestId) : null;
    const e = r.employeeId ? empBy.get(r.employeeId) : null;
    return {
      id: r.id,
      employee: e?.fullName ?? "Unknown",
      code: e?.code ?? "",
      punchLocal: r.punchLocal.toISOString().slice(0, 19),
      receivedAt: r.receivedAt.toISOString(),
      phoneTime: r.flags.includes("CLOCK_CHANGED") && d ? d.clientAt.toISOString() : null,
      direction: r.direction,
      flags: r.flags,
      reasons: Array.isArray(p.checks) ? p.checks.map(String) : [],
      lat: r.gpsLat == null ? null : Number(r.gpsLat),
      lng: r.gpsLng == null ? null : Number(r.gpsLng),
      accuracyM: d?.accuracyM ?? null,
      status: !d?.approvalRequestId ? "COUNTED" : a === "APPROVED" || a === "AUTO_APPROVED" ? "APPROVED" : a === "REJECTED" || a === "WITHDRAWN" || a === "CANCELLED" ? "REJECTED" : "WAITING",
    };
  });
  return ok({ rows, counts: { "looks-wrong": cWrong, offline: cOffline, all: cAll } });
}
