import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { AnyBody, str, unwrap } from "@/lib/services/leave/api";
import { applyLeave, listRequests } from "@/lib/services/leave/requests";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/requests?scope=mine|team|all&status=&from=&to=&cursor=
export const GET = authed(LEAVE_ANY, async (req, { ctx }) => {
  const q = req.nextUrl.searchParams;
  const r = unwrap(
    await listRequests(ctx, {
      scope: (str(q.get("scope")) as "mine" | "team" | "all" | undefined) ?? "mine",
      status: str(q.get("status")) as never,
      employeeId: str(q.get("employeeId")),
      from: str(q.get("from")),
      to: str(q.get("to")),
      leaveTypeId: str(q.get("leaveTypeId")),
      q: str(q.get("q")),
      take: Number(q.get("take")) || undefined,
      cursor: str(q.get("cursor")),
    }),
  );
  return ok(r.data.items, { nextCursor: r.data.nextCursor, pending: r.data.counts.pending });
});

// POST /api/v1/leave/requests {leaveTypeId, from, to, fromPortion?, toPortion?, reason?} → 201 with the request
export const POST = authed(LEAVE_ANY, async (req, { ctx }) => {
  const body = await readBody(req, AnyBody);
  const r = unwrap(await applyLeave(ctx, body as never));
  return ok({ ...r.data, message: r.message }, undefined, { status: 201 });
});
