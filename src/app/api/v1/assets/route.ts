import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { ASSETS_REGISTER, unwrap } from "@/lib/services/assets/api";
import { listAssets } from "@/lib/services/assets/register";
import { AssetListQuerySchema } from "@/shared/assets";

// GET /api/v1/assets?q=&status=&categoryId=&branchId=&page=  (HR Admin, MD: the register; retired hidden unless status=RETIRED)
export const GET = authed(ASSETS_REGISTER, async (req, { ctx }) => {
  const q = readQuery(req, AssetListQuerySchema);
  const r = unwrap(await listAssets(ctx, q));
  return ok(r.data.items, { page: r.data.page, pageSize: r.data.pageSize, pages: r.data.pages, total: r.data.total });
});
