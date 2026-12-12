import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { str, unwrap } from "@/lib/services/leave/api";
import { teamCalendar, whoIsOff } from "@/lib/services/leave/calendar";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/calendar?month=YYYY-MM&scope=team|all&branchId=&page=   → month grid
// GET /api/v1/leave/calendar?date=YYYY-MM-DD&scope=team|all               → who is off that day
export const GET = authed(LEAVE_ANY, async (req, { ctx }) => {
  const q = req.nextUrl.searchParams;
  const scope = q.get("scope") === "all" ? "all" : "team";
  if (q.get("date")) return ok(unwrap(await whoIsOff(ctx, { date: q.get("date")!, scope })).data);
  return ok(unwrap(await teamCalendar(ctx, { month: str(q.get("month")), scope, branchId: str(q.get("branchId")), page: Number(q.get("page")) || 1 })).data);
});
