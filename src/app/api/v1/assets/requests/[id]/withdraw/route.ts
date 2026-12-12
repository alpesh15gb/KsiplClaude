import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/assets/api";
import { withdrawAssetRequest } from "@/lib/services/assets/requests";

// POST /api/v1/assets/requests/{id}/withdraw: withdraw my own pending or approved request.
export const POST = authed<{ id: string }>("assets.self", async (_req, { ctx, params }) => {
  const r = unwrap(await withdrawAssetRequest(ctx, params.id));
  return ok({ ...r.data, message: r.message });
});
