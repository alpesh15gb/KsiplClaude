// Asset categories (spec §10.1): laptop, phone, SIM, vehicle, tools, PPE… configurable by HR.
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ASSETS_TEAM, ASSETS_VIEW } from "@/lib/modules/assets";
import { NO_ACCESS, NOT_FOUND, fail, ok, parse, prismaFailure, writeAudit, zBool, zOpt, zOptInt, zReq, type Result } from "@/lib/services/org-common";
import type { AssetCategoryView } from "@/shared/assets";
import { CATEGORY_ICONS, canManageAssets } from "./common";

export type CategoryRow = AssetCategoryView & {
  usefulLifeMonths: number | null;
  sortOrder: number;
  counts: { total: number; issued: number; inStock: number };
};

const categorySchema = z.object({
  code: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    z.string({ error: "Enter a tag prefix" }).regex(/^[A-Z]{2,6}$/, "Use 2 to 6 letters, e.g. LAP"),
  ),
  name: zReq("a name", 60),
  icon: z.preprocess((v) => (typeof v === "string" && v ? v : "box"), z.enum(CATEGORY_ICONS, { error: "Pick an icon." })),
  description: zOpt(200),
  usefulLifeMonths: zOptInt("useful life", 1, 600),
  requestable: zBool.default(true),
  isActive: zBool.default(true),
  sortOrder: zOptInt("order", 0, 999),
});
export type CategoryInput = Partial<z.input<typeof categorySchema>>;

const anyAssetPermission = (ctx: AppContext) =>
  can(ctx.roles, "assets.self") || can(ctx.roles, "assets.manage") || can(ctx.roles, ASSETS_VIEW) || can(ctx.roles, ASSETS_TEAM);

/** Categories with counts. Inactive ones only for HR when asked. */
export async function listCategories(ctx: AppContext, opts: { includeInactive?: boolean; requestableOnly?: boolean } = {}): Promise<Result<CategoryRow[]>> {
  if (!anyAssetPermission(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const where = {
    tenantId: T,
    ...(opts.includeInactive && canManageAssets(ctx) ? {} : { isActive: true }),
    ...(opts.requestableOnly ? { requestable: true } : {}),
  };
  const [rows, grouped] = await Promise.all([
    prisma.assetCategory.findMany({ where, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.asset.groupBy({ by: ["categoryId", "status"], where: { tenantId: T, status: { not: "RETIRED" } }, _count: { _all: true } }),
  ]);
  return ok(
    rows.map((c) => {
      const g = grouped.filter((x) => x.categoryId === c.id);
      const n = (s: string) => g.find((x) => x.status === s)?._count._all ?? 0;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        icon: c.icon,
        description: c.description,
        requestable: c.requestable,
        isActive: c.isActive,
        usefulLifeMonths: c.usefulLifeMonths,
        sortOrder: c.sortOrder,
        counts: { total: g.reduce((a, x) => a + x._count._all, 0), issued: n("ISSUED"), inStock: n("IN_STOCK") },
      };
    }),
  );
}

export async function createCategory(ctx: AppContext, input: CategoryInput): Promise<Result<{ id: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(categorySchema, input);
  if (!p.ok) return p;
  const d = p.data;
  try {
    const max = await prisma.assetCategory.aggregate({ where: { tenantId: ctx.tenant.id }, _max: { sortOrder: true } });
    const row = await prisma.assetCategory.create({
      data: { ...d, sortOrder: d.sortOrder ?? (max._max.sortOrder ?? 0) + 10, tenantId: ctx.tenant.id },
    });
    await writeAudit(ctx, "assets.category.create", "AssetCategory", row.id, { after: d });
    return ok({ id: row.id }, `${d.name} added.`);
  } catch (e) {
    return prismaFailure(e, "category");
  }
}

export async function updateCategory(ctx: AppContext, id: string, input: CategoryInput): Promise<Result<{ id: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(categorySchema, input);
  if (!p.ok) return p;
  const before = await prisma.assetCategory.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!before) return fail(404, NOT_FOUND);
  const d = p.data;
  if (d.code !== before.code) {
    const used = await prisma.asset.count({ where: { tenantId: ctx.tenant.id, categoryId: id } });
    if (used) return fail(409, "Assets already carry this tag prefix, so it can't change. Add a new category instead.", { code: ["Already used on asset tags."] });
  }
  try {
    await prisma.assetCategory.update({ where: { id }, data: { ...d, sortOrder: d.sortOrder ?? before.sortOrder } });
    await writeAudit(ctx, "assets.category.update", "AssetCategory", id, {
      before: { code: before.code, name: before.name, icon: before.icon, requestable: before.requestable, isActive: before.isActive, usefulLifeMonths: before.usefulLifeMonths },
      after: d,
    });
    return ok({ id }, `${d.name} saved.`);
  } catch (e) {
    return prismaFailure(e, "category");
  }
}
