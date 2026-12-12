import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { str, unwrap } from "@/lib/services/leave/api";
import { getLedger } from "@/lib/services/leave/balances";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/ledger?employeeId=&year=&leaveTypeId= → every credit and debit behind a balance
export const GET = authed(LEAVE_ANY, async (req, { ctx }) => {
  const q = req.nextUrl.searchParams;
  return ok(unwrap(await getLedger(ctx, { employeeId: str(q.get("employeeId")), year: Number(q.get("year")) || undefined, leaveTypeId: str(q.get("leaveTypeId")) })).data.rows);
});
