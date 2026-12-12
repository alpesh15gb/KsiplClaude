import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { listActiveShiftSummaries } from "@/lib/services/shifts-plans";

// GET /api/v1/shifts: the company's active shifts, for display (names, timings, colours).
export const GET = authed(["attendance.self", "attendance.team", "attendance.all", "attendance.manage"], async (_req, { ctx }) =>
  ok(await listActiveShiftSummaries(ctx.tenant.id)),
);
