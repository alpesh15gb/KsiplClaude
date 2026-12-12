import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { ASSETS_ANY, unwrap } from "@/lib/services/assets/api";
import { getAsset } from "@/lib/services/assets/register";

// GET /api/v1/assets/{id}: one asset with its history. HR/MD see everything; the holder
// and their supervisor see it without cost and only the stretches they may see.
export const GET = authed<{ id: string }>(ASSETS_ANY, async (_req, { ctx, params }) => {
  const { canManage, ...asset } = unwrap(await getAsset(ctx, params.id)).data;
  return ok(asset, { canManage });
});
