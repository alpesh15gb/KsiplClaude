import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { AnyBody, unwrap } from "@/lib/services/leave/api";
import { claimCompOff, listCompOff } from "@/lib/services/leave/admin";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/comp-off → my comp-off credits and claims
export const GET = authed(LEAVE_ANY, async (_req, { ctx }) => ok(unwrap(await listCompOff(ctx)).data.items));

// POST /api/v1/leave/comp-off {workedDate, portion: "FULL"|"HALF", note?} → claim for a weekly off or holiday worked
export const POST = authed(LEAVE_ANY, async (req, { ctx }) => {
  const body = await readBody(req, AnyBody);
  const r = unwrap(await claimCompOff(ctx, body as never));
  return ok({ ...r.data, message: r.message }, undefined, { status: 201 });
});
