import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/assets/api";
import { issueAsset } from "@/lib/services/assets/assignments";
import { AssetIssueBodySchema } from "@/shared/assets";

// POST /api/v1/assets/{id}/issue {employeeId, condition?, note?, expectedReturn?, requestId?} (HR Admin)
// 409 when the asset isn't in stock (already issued, in repair, lost or retired).
export const POST = authed<{ id: string }>("assets.manage", async (req, { ctx, params }) => {
  const body = await readBody(req, AssetIssueBodySchema);
  const r = unwrap(await issueAsset(ctx, params.id, body));
  return ok({ ...r.data, message: r.message }, undefined, { status: 201 });
});
