import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { availableReports } from "@/lib/services/reports";

// GET /api/v1/reports: the reports this person can open (supervisors: their team;
// MD, HR, payroll, auditor: the company), plus closed ones with the reason.
export const GET = authed(["reports.team", "reports.all", "reports.payroll"], async (_req, { ctx }) => {
  const { access, reports, locked } = availableReports(ctx);
  return ok({
    scope: access.scope,
    reports: reports.map((d) => ({ key: d.key, area: d.area, title: d.title, description: d.description, icon: d.icon, period: d.period, statuses: d.statuses ?? [] })),
    locked: locked.map((l) => ({ key: l.def.key, title: l.def.title, reason: l.reason })),
  });
});
