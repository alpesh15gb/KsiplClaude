import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/leave/api";
import { getMyHolidays } from "@/lib/services/leave/holidays";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/holidays?year= → my branch's holidays, optional holidays and picks left
export const GET = authed(LEAVE_ANY, async (req, { ctx }) => {
  const year = Number(req.nextUrl.searchParams.get("year")) || undefined;
  return ok(unwrap(await getMyHolidays(ctx, { year })).data);
});
