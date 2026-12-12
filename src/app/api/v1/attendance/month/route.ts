import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { getMonth } from "@/lib/services/attendance/views";
import { AttendanceMonthQuerySchema, type AttendanceMonthResponse } from "@/shared/attendance";
import { needEmployee, toApiMonth, unwrap } from "../_lib/map";

// GET /api/v1/attendance/month?month=YYYY-MM[&employeeId=]: one month of days (status, letter, times, flags) and the
// summary. Default: this month, me. Another person's month needs attendance.team (my team) or attendance.all.
export const GET = authed(["attendance.self", "attendance.team", "attendance.all"], async (req, { ctx }) => {
  const q = readQuery(req, AttendanceMonthQuerySchema);
  needEmployee(ctx, q.employeeId);
  return ok<AttendanceMonthResponse>(toApiMonth(unwrap(await getMonth(ctx, { month: q.month, employeeId: q.employeeId }))));
});
