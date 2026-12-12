import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { ASSETS_ANY, unwrap } from "@/lib/services/assets/api";
import { listCategories } from "@/lib/services/assets/categories";

// GET /api/v1/assets/categories?requestable=true: active categories (for the request form).
export const GET = authed(ASSETS_ANY, async (req, { ctx }) => {
  const requestableOnly = ["true", "1"].includes(req.nextUrl.searchParams.get("requestable") ?? "");
  const r = unwrap(await listCategories(ctx, { requestableOnly }));
  return ok(r.data.map(({ id, code, name, icon, description, requestable, isActive }) => ({ id, code, name, icon, description, requestable, isActive })));
});
