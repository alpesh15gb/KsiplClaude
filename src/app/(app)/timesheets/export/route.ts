import { getContext, audit } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { addDaysKey, daysBetweenKeys, istDateKey, TIMESHEET_STATUS_LABEL, weekStartKey, type TimesheetStatusKey } from "@/lib/services/tasks/core";
import { exportEntries } from "@/lib/services/tasks/timesheets";
import { seesAllTasks } from "@/lib/services/tasks/people";
import { toCsv, writeXlsx } from "@/lib/services/tasks/xlsx";

// Timesheet hours as Excel or CSV, one row per entry (spec §8.5).
// /timesheets/export?format=xlsx|csv&from=YYYY-MM-DD&to=YYYY-MM-DD&scope=self|team|all
// Cookie session; self needs timesheet.self, team and all need timesheet.team
// (all = whole company for MD / HR Admin, otherwise the same as team).
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const validKey = (v: string | null) => (v && KEY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);

export async function GET(request: Request) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to download timesheets.", { status: 401 });
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const scopeParam = url.searchParams.get("scope");
  const scope: "self" | "team" | "all" = scopeParam === "team" || scopeParam === "all" ? scopeParam : "self";

  if (scope === "self" && !can(ctx.roles, "timesheet.self")) return new Response("You don't have access to timesheets.", { status: 403 });
  if (scope !== "self" && !can(ctx.roles, "timesheet.team")) return new Response("You don't have access to team timesheets.", { status: 403 });
  if (scope === "self" && !ctx.employee) return new Response("Your login isn't linked to an employee record yet. Ask HR Admin to link it.", { status: 400 });

  const today = istDateKey(new Date());
  let from = validKey(url.searchParams.get("from")) ?? weekStartKey(today);
  let to = validKey(url.searchParams.get("to")) ?? addDaysKey(from, 6);
  if (to < from) [from, to] = [to, from];
  if (daysBetweenKeys(from, to) > 366) return new Response("Pick a range of one year or less.", { status: 400 });

  const rows = await exportEntries(ctx, { fromKey: from, toKey: to, scope });
  const header = ["Date", "Employee ID", "Name", "Department", "Project / site", "Work type", "Bill / WO / item", "Party", "Stage", "Task", "Activity", "Hours", "Note", "Status"];
  const body = rows.map((r) => [
    new Date(`${r.date}T00:00:00Z`),
    r.code,
    r.name,
    r.department,
    r.project,
    r.workType,
    r.item,
    r.party,
    r.stage,
    r.task,
    r.activity,
    r.hours,
    r.note,
    TIMESHEET_STATUS_LABEL[r.status as TimesheetStatusKey] ?? r.status,
  ]);
  const totalHours = Math.round(rows.reduce((s, r) => s + r.hours, 0) * 100) / 100;
  const table = [header, ...body, ...(rows.length ? [[null, null, "Total", null, null, null, null, null, null, null, null, totalHours, null, null]] : [])];

  try {
    const everyone = scope === "all" && (seesAllTasks(ctx) || ctx.roles.includes("HR_ADMIN"));
    await audit(ctx, "tasks.timesheet.export", "Timesheet", null, { after: { format, from, to, scope: everyone ? "all" : scope, rows: rows.length } });
  } catch {
    // the download still works if the audit write fails
  }

  const name = `timesheets-${scope}-${from}-to-${to}`;
  if (format === "csv") {
    return new Response(toCsv(table), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" },
    });
  }
  const buf = writeXlsx([{ name: "Timesheets", rows: table, widths: [12, 12, 24, 18, 28, 16, 30, 22, 18, 32, 18, 8, 40, 12] }]);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
