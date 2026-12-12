import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/assets/api";
import { createAssetRequest, myAssetRequests } from "@/lib/services/assets/requests";
import { AssetRequestBodySchema } from "@/shared/assets";

// GET /api/v1/assets/requests: my requests, newest first.
export const GET = authed("assets.self", async (_req, { ctx }) => ok(unwrap(await myAssetRequests(ctx, { take: 50 })).data));

// POST /api/v1/assets/requests {categoryId, reasonKind?, reason, neededBy?} → 201
// Goes to the reporting manager, then HR (core approvals, module "assets", type ASSET_REQUEST).
export const POST = authed("assets.self", async (req, { ctx }) => {
  const body = await readBody(req, AssetRequestBodySchema);
  const r = unwrap(await createAssetRequest(ctx, body));
  return ok({ ...r.data, message: r.message }, undefined, { status: 201 });
});
