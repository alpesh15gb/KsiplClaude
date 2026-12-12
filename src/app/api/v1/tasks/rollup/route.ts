import { ApiError, ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { canAny } from "@/lib/rbac";
import { departmentRollup, rollup } from "@/lib/services/tasks/report";
import { call, metrics, period, rollupRow } from "@/app/api/v1/tasks/_lib/api";
import { TaskRollupQuerySchema, type TaskRollupResponse } from "@/shared/tasks";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

// GET /api/v1/tasks/rollup?period=&from=&to=&view=manager|department&all=true&under=
// One row per manager (directly under me, every manager with all=true, or under
// someone with under=). Managers see only managers in their own tree; the
// company line and the department view are for MD / HR Admin / Auditor.
export const GET = authed(["tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW], async (req, { ctx }) => {
  const q = readQuery(req, TaskRollupQuerySchema);
  const company = canAny(ctx.roles, ["tasks.viewAll", TASKS_REPORT_VIEW]);
  const custom = q.from && q.to ? { from: q.from, to: q.to } : undefined;
  if (q.view === "department") {
    if (!company) throw new ApiError(403, "forbidden", "The department view is for MD, HR Admin and Auditor.");
    const d = await call(() => departmentRollup(ctx, { period: q.period, custom }));
    const data: TaskRollupResponse = {
      period: period(d.period),
      view: "department",
      company: null,
      companyTrend: null,
      presentPct: null,
      managers: [],
      departments: d.rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId, depth: r.depth, headcount: r.headcount, metrics: metrics(r.metrics), trend: r.trend })),
    };
    return ok(data);
  }
  const r = await call(() => rollup(ctx, { period: q.period, custom, allManagers: q.all, underId: q.under ?? null }));
  const data: TaskRollupResponse = {
    period: period(r.period),
    view: "manager",
    company: company ? metrics(r.company) : null,
    companyTrend: company ? r.companyTrend : null,
    presentPct: company ? r.presentPct : null,
    managers: r.rows.map(rollupRow),
    departments: [],
  };
  return ok(data);
});
