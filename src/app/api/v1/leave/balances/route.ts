import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { str, unwrap } from "@/lib/services/leave/api";
import { getBalances } from "@/lib/services/leave/balances";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/balances?employeeId=&year=  → my (or a team member's) balance cards
export const GET = authed(LEAVE_ANY, async (req, { ctx }) => {
  const q = req.nextUrl.searchParams;
  const r = unwrap(await getBalances(ctx, { employeeId: str(q.get("employeeId")), year: Number(q.get("year")) || undefined }));
  return ok(r.data);
});
