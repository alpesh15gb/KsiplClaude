import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/assets/api";
import { returnAsset } from "@/lib/services/assets/assignments";
import { AssetReturnBodySchema } from "@/shared/assets";

// POST /api/v1/assets/{id}/return {condition, note?, branchId?} (HR Admin)
// Closes the open assignment; the asset goes to stock, or to repair when "NOT_WORKING".
export const POST = authed<{ id: string }>("assets.manage", async (req, { ctx, params }) => {
  const body = await readBody(req, AssetReturnBodySchema);
  const r = unwrap(await returnAsset(ctx, params.id, body));
  return ok({ ...r.data, message: r.message });
});
