import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/leave/api";
import { getRequest } from "@/lib/services/leave/requests";
import { LEAVE_ANY } from "../../_perm";

// GET /api/v1/leave/requests/:id → the request with its days, approval steps and what I can do with it
export const GET = authed<{ id: string }>(LEAVE_ANY, async (_req, { ctx, params }) => ok(unwrap(await getRequest(ctx, params.id)).data));
