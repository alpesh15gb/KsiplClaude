import { ApiError, ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/assets/api";
import { assetsHeldBy } from "@/lib/services/assets/assignments";
import { myAssetRequests } from "@/lib/services/assets/requests";
import type { MyAssetsResponse } from "@/shared/assets";

// GET /api/v1/assets/mine: what I hold now and my recent requests.
export const GET = authed("assets.self", async (_req, { ctx }) => {
  const me = ctx.actor.employeeId;
  if (!me) throw new ApiError(404, "no_employee", "Your account isn't linked to an employee record, so no assets can be issued to you.");
  const [held, reqs] = await Promise.all([assetsHeldBy(ctx, me), myAssetRequests(ctx, { take: 20 })]);
  const body: MyAssetsResponse = { assets: unwrap(held).data, requests: unwrap(reqs).data };
  return ok(body);
});
