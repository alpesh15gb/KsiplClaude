import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { getTeamDay } from "@/lib/services/attendance/views";
import { TeamTodayQuerySchema, type TeamTodayResponse } from "@/shared/attendance";
import { toApiTeamToday, unwrap } from "../../_lib/map";

// GET /api/v1/attendance/team/today?date=YYYY-MM-DD: my team (or, for HR, everyone) on one day, grouped
// Not punched · Late · Present · On leave · Off. Default: today (IST).
export const GET = authed(["attendance.team", "attendance.all"], async (req, { ctx }) => {
  const q = readQuery(req, TeamTodayQuerySchema);
  return ok<TeamTodayResponse>(toApiTeamToday(unwrap(await getTeamDay(ctx, { date: q.date }))));
});
