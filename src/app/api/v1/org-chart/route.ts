import { notFound, ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { departmentChart, reportingChart, ORG_SUBTREE_DEPTH } from "@/lib/api/org";
import { OrgChartQuerySchema } from "@/shared/schemas";

// GET /api/v1/org-chart?view=reporting|department
// Reporting view loads lazily: the top 3 levels by default; expand a person
// with ?rootId=<employeeId>&depth=2 (their node plus 2 levels below).
// depth=all returns the whole tree (heavy for big companies).
export const GET = authed("orgchart.view", async (req, { ctx }) => {
  const q = readQuery(req, OrgChartQuerySchema);
  if (q.view === "department") return ok(await departmentChart(ctx.tenant.id));
  // `depth` counts levels below the root person for rootId, levels from the top otherwise.
  const depth = q.depth === "all" ? "all" : q.rootId ? (q.depth ?? ORG_SUBTREE_DEPTH) + 1 : q.depth;
  const res = await reportingChart(ctx.tenant.id, { rootId: q.rootId ?? null, depth });
  if (!res) throw notFound("That person");
  // Echo depth the way it was asked: levels below the person for rootId.
  return ok(q.rootId && res.view === "reporting" && res.depth !== null ? { ...res, depth: res.depth - 1 } : res);
});
