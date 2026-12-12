import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { getDayDetail } from "@/lib/services/attendance/views";
import { AttendanceDayQuerySchema, type AttendanceDayResponse } from "@/shared/attendance";
import { needEmployee, toApiDayDetail, unwrap } from "../_lib/map";

// GET /api/v1/attendance/day?date=YYYY-MM-DD[&employeeId=]: one day with every punch (machine, phone, fixes) and
// the requests that cover it.
export const GET = authed(["attendance.self", "attendance.team", "attendance.all"], async (req, { ctx }) => {
  const q = readQuery(req, AttendanceDayQuerySchema);
  needEmployee(ctx, q.employeeId);
  return ok<AttendanceDayResponse>(toApiDayDetail(unwrap(await getDayDetail(ctx, { date: q.date, employeeId: q.employeeId }))));
});
