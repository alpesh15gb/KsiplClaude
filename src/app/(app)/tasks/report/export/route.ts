import { getContext } from "@/lib/auth/session";
import { istDateKey } from "@/lib/services/tasks/core";
import { auditSafe } from "@/lib/services/tasks/audit";
import { STATUS_FILTER_LABEL, canOpenReport, exportSheets, filterOptions, loadBoard, parseReportQuery } from "@/lib/services/tasks/ui-report";
import { toCsv, writeXlsx } from "@/lib/services/tasks/xlsx";

// Download of the work report board (spec §7.8 Export), with the same period,
// scope and filters as the screen. Cookie-authenticated (same session as the
// page). ?format=xlsx (default) | csv; for CSV, ?sheet=people gives the
// summary by person instead of the task list.
export async function GET(request: Request) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to export the work report.", { status: 401 });
  if (!canOpenReport(ctx)) return new Response("You don't have access to the work report.", { status: 403 });

  const url = new URL(request.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const now = new Date();
  const q = parseReportQuery(sp, now);
  const format = sp.format === "csv" ? "csv" : "xlsx";

  let view;
  try {
    view = await loadBoard(ctx, q, now);
  } catch (e) {
    if (e instanceof Error && e.message === "forbidden") return new Response("You don't have access to that team's report.", { status: 403 });
    throw e;
  }

  const options = await filterOptions(ctx, view.allPeople);
  const pick = (list: { value: string; label: string }[], v?: string) => list.find((o) => o.value === v)?.label;
  const filters = [
    q.project && `Project: ${pick(options.projects, q.project) ?? "—"}`,
    q.category && `Category: ${pick(options.categories, q.category) ?? "—"}`,
    q.priority && `Priority: ${pick(options.priorities, q.priority)}`,
    q.person && `Person: ${pick(options.people, q.person) ?? "—"}`,
    q.mine && "Assigned by me",
    q.status && `Status: ${STATUS_FILTER_LABEL[q.status]}`,
  ].filter(Boolean) as string[];
  const scopeLabel = `${view.manager ? `${view.manager.name}'s ` : ""}${q.scope === "all" ? "whole team" : "direct reports"} (${view.scopeSize} ${view.scopeSize === 1 ? "person" : "people"})`;
  const sheets = exportSheets(view, { scopeLabel, filtersLabel: filters.join(" · "), generatedBy: ctx.user.name, now });

  const p = view.period;
  const stamp = p.fromKey === p.toKey ? p.fromKey : `${p.fromKey}-to-${p.toKey}`;
  const name = `work-report-${stamp}`;

  await auditSafe(ctx, "tasks.report_export", "TaskReport", view.manager?.id ?? ctx.employee?.id ?? null, {
    after: { format, period: { from: p.fromKey, to: p.toKey }, scope: q.scope, manager: q.manager ?? null, filters, rows: view.tasks.length, generatedOn: istDateKey(now) },
  });

  if (format === "csv") {
    const rows = sp.sheet === "people" ? sheets[0].rows : sheets[1].rows;
    const file = sp.sheet === "people" ? `${name}-people.csv` : `${name}.csv`;
    return new Response(toCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const body = writeXlsx(sheets);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      "Content-Length": String(body.length),
      "Cache-Control": "no-store",
    },
  });
}
