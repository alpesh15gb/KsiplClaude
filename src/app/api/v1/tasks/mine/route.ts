import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { myTasks } from "@/lib/services/tasks/tasks";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { call, listItem, mapsFor, needEmployee } from "@/app/api/v1/tasks/_lib/api";
import type { MyTasksResponse } from "@/shared/tasks";

// GET /api/v1/tasks/mine: my tasks in four sections (New · Today · Upcoming · Done).
export const GET = authed("tasks.self", async (_req, { ctx }) => {
  needEmployee(ctx);
  const now = new Date();
  const [m, settings] = await Promise.all([call(() => myTasks(ctx, now)), getTaskSettings(ctx.tenant.id)]);
  const maps = await mapsFor(ctx.tenant.id, [...m.new, ...m.today, ...m.upcoming, ...m.done], { people: m.people, projects: m.projects });
  const map = (rows: typeof m.today) => rows.map((t) => listItem(t, maps, now, settings.dueSoonMinutes));
  const data: MyTasksResponse = {
    new: map(m.new),
    today: map(m.today),
    upcoming: map(m.upcoming),
    done: map(m.done),
    counts: { new: m.new.length, today: m.today.length, upcoming: m.upcoming.length, done: m.done.length, blocked: m.blocked, overdue: m.overdue },
  };
  return ok(data);
});
