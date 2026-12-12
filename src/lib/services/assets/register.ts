// Asset register (spec §10.2): list with search and filters, stock overview,
// add, edit and one asset's detail with its history.
import "server-only";
import { z } from "zod";
import type { AssetCondition, AssetStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { NO_ACCESS, NOT_FOUND, fail, ok, parse, prismaFailure, writeAudit, zOpt, zOptDate, zReq, type Result } from "@/lib/services/org-common";
import {
  ASSET_CONDITIONS,
  ASSET_CONDITION_LABEL,
  ASSET_STATUSES,
  type AssetAssignmentView,
  type AssetDetail,
  type AssetEventTypeKey,
  type AssetEventView,
  type AssetListItem,
  type AssetPerson,
} from "@/shared/assets";
import { branchNames, canManageAssets, canSeeEmployeeAssets, canViewRegister, dateKey, people, unknownPerson, userNames, type Db } from "./common";

export const ASSETS_PAGE_SIZE = 25;

// ─── List ──────────────────────────────────────────────────────────────────

const listSchema = z.object({
  q: z.string().trim().max(80).optional().catch(undefined),
  status: z.enum(ASSET_STATUSES).optional().catch(undefined),
  categoryId: z.string().trim().max(40).optional().catch(undefined),
  branchId: z.string().trim().max(40).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).optional().catch(undefined),
});
export type ListAssetsInput = z.input<typeof listSchema>;

export type AssetList = { items: AssetListItem[]; total: number; page: number; pageSize: number; pages: number };

type AssetRow = Prisma.AssetGetPayload<{ include: { category: true } }>;

/** Turns asset rows into list items (holders, branches and open assignments looked up in bulk). */
export async function toListItems(tenantId: string, rows: AssetRow[], showCost: boolean, db: Db = prisma): Promise<AssetListItem[]> {
  const open = rows.some((r) => r.holderEmployeeId)
    ? await db.assetAssignment.findMany({
        where: { tenantId, assetId: { in: rows.filter((r) => r.holderEmployeeId).map((r) => r.id) }, returnedAt: null },
        select: { assetId: true, issuedAt: true, expectedReturn: true },
      })
    : [];
  const openBy = new Map(open.map((o) => [o.assetId, o]));
  const [who, branches] = await Promise.all([
    people(tenantId, rows.map((r) => r.holderEmployeeId), db),
    branchNames(tenantId, rows.map((r) => r.branchId), db),
  ]);
  return rows.map((r) => {
    const a = openBy.get(r.id);
    return {
      id: r.id,
      tag: r.tag,
      name: r.name,
      category: { id: r.category.id, code: r.category.code, name: r.category.name, icon: r.category.icon },
      serialNumber: r.serialNumber,
      make: r.make,
      model: r.model,
      status: r.status,
      condition: r.condition,
      branch: r.branchId ? { id: r.branchId, name: branches.get(r.branchId) ?? "Unknown branch" } : null,
      locationNote: r.locationNote,
      holder: r.holderEmployeeId ? (who.get(r.holderEmployeeId) ?? unknownPerson(r.holderEmployeeId)) : null,
      issuedAt: a?.issuedAt.toISOString() ?? null,
      expectedReturn: dateKey(a?.expectedReturn),
      purchaseDate: dateKey(r.purchaseDate),
      purchaseCostPaise: showCost ? r.purchaseCostPaise : null,
      warrantyEnd: dateKey(r.warrantyEnd),
    };
  });
}

/** The register, for HR (manage) and the MD (read-only). */
export async function listAssets(ctx: AppContext, input: ListAssetsInput = {}): Promise<Result<AssetList>> {
  if (!canViewRegister(ctx)) return fail(403, NO_ACCESS);
  const f = listSchema.parse(input ?? {});
  const T = ctx.tenant.id;
  const where: Prisma.AssetWhereInput = { tenantId: T };
  if (f.status) where.status = f.status;
  else where.status = { not: "RETIRED" };
  if (f.categoryId) where.categoryId = f.categoryId;
  if (f.branchId) where.branchId = f.branchId;
  if (f.q) {
    const holders = await prisma.employee.findMany({
      where: { tenantId: T, OR: [{ fullName: { contains: f.q, mode: "insensitive" } }, { code: { equals: f.q, mode: "insensitive" } }] },
      select: { id: true },
      take: 200,
    });
    where.OR = [
      { tag: { contains: f.q, mode: "insensitive" } },
      { name: { contains: f.q, mode: "insensitive" } },
      { serialNumber: { contains: f.q, mode: "insensitive" } },
      { make: { contains: f.q, mode: "insensitive" } },
      { model: { contains: f.q, mode: "insensitive" } },
      ...(holders.length ? [{ holderEmployeeId: { in: holders.map((h) => h.id) } }] : []),
    ];
  }
  const page = f.page ?? 1;
  const [total, rows] = await Promise.all([
    prisma.asset.count({ where }),
    prisma.asset.findMany({ where, include: { category: true }, orderBy: [{ tag: "asc" }], skip: (page - 1) * ASSETS_PAGE_SIZE, take: ASSETS_PAGE_SIZE }),
  ]);
  const items = await toListItems(T, rows, true);
  return ok({ items, total, page, pageSize: ASSETS_PAGE_SIZE, pages: Math.max(1, Math.ceil(total / ASSETS_PAGE_SIZE)) });
}

export type StockCard = {
  categoryId: string;
  name: string;
  icon: string;
  total: number;
  issued: number;
  inStock: number;
  inRepair: number;
  lost: number;
  valuePaise: number;
};
export type StockOverview = { cards: StockCard[]; totals: Omit<StockCard, "categoryId" | "name" | "icon"> };

/** Per category: total, issued, available, in repair, lost and purchase value (retired left out). */
export async function stockOverview(ctx: AppContext): Promise<Result<StockOverview>> {
  if (!canViewRegister(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const [cats, grouped] = await Promise.all([
    prisma.assetCategory.findMany({ where: { tenantId: T }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    prisma.asset.groupBy({ by: ["categoryId", "status"], where: { tenantId: T, status: { not: "RETIRED" } }, _count: { _all: true }, _sum: { purchaseCostPaise: true } }),
  ]);
  const cards: StockCard[] = cats
    .map((c) => {
      const g = grouped.filter((x) => x.categoryId === c.id);
      const n = (s: AssetStatus) => g.find((x) => x.status === s)?._count._all ?? 0;
      return {
        categoryId: c.id,
        name: c.name,
        icon: c.icon,
        total: g.reduce((a, x) => a + x._count._all, 0),
        issued: n("ISSUED"),
        inStock: n("IN_STOCK"),
        inRepair: n("IN_REPAIR"),
        lost: n("LOST"),
        valuePaise: g.reduce((a, x) => a + (x._sum.purchaseCostPaise ?? 0), 0),
      };
    })
    .filter((c) => c.total > 0 || cats.find((x) => x.id === c.categoryId)?.isActive);
  const sum = (k: keyof StockOverview["totals"]) => cards.reduce((a, c) => a + c[k], 0);
  return ok({ cards, totals: { total: sum("total"), issued: sum("issued"), inStock: sum("inStock"), inRepair: sum("inRepair"), lost: sum("lost"), valuePaise: sum("valuePaise") } });
}

// ─── Detail ────────────────────────────────────────────────────────────────

const EVENT_TITLE: Record<AssetEventTypeKey, (who: string | null) => string> = {
  ADDED: () => "Added to the register",
  EDITED: () => "Details changed",
  ISSUED: (w) => `Issued to ${w ?? "someone"}`,
  RETURNED: (w) => `Taken back from ${w ?? "someone"}`,
  SENT_TO_REPAIR: () => "Sent for repair",
  BACK_FROM_REPAIR: () => "Back from repair",
  MARKED_LOST: (w) => (w ? `Reported lost while with ${w}` : "Reported lost"),
  FOUND: () => "Found and back in stock",
  RETIRED: () => "Retired",
};

export async function assignmentViews(tenantId: string, rows: Prisma.AssetAssignmentGetPayload<{ include: { asset: { include: { category: true } } } }>[], db: Db = prisma): Promise<AssetAssignmentView[]> {
  const [who, users] = await Promise.all([
    people(tenantId, rows.map((r) => r.employeeId), db),
    userNames(tenantId, rows.flatMap((r) => [r.issuedByUserId, r.returnedByUserId]), db),
  ]);
  return rows.map((r) => ({
    id: r.id,
    asset: { id: r.asset.id, tag: r.asset.tag, name: r.asset.name, categoryName: r.asset.category.name },
    employee: who.get(r.employeeId) ?? unknownPerson(r.employeeId),
    issuedAt: r.issuedAt.toISOString(),
    issuedBy: r.issuedByUserId ? (users.get(r.issuedByUserId) ?? null) : null,
    conditionAtIssue: r.conditionAtIssue,
    issueNote: r.issueNote,
    expectedReturn: dateKey(r.expectedReturn),
    returnedAt: r.returnedAt?.toISOString() ?? null,
    returnedBy: r.returnedByUserId ? (users.get(r.returnedByUserId) ?? null) : null,
    conditionAtReturn: r.conditionAtReturn,
    returnNote: r.returnNote,
  }));
}

/**
 * One asset with its history. HR and the MD see everything; the holder and
 * their supervisor see the asset and only the stretches of time involving people
 * they may see (no cost).
 */
export async function getAsset(ctx: AppContext, id: string): Promise<Result<AssetDetail & { canManage: boolean }>> {
  const T = ctx.tenant.id;
  const row = await prisma.asset.findFirst({ where: { id, tenantId: T }, include: { category: true } });
  if (!row) return fail(404, NOT_FOUND);
  const full = canViewRegister(ctx);
  if (!full && !(row.holderEmployeeId && canSeeEmployeeAssets(ctx, row.holderEmployeeId))) return fail(403, NO_ACCESS);
  const [item] = await toListItems(T, [row], full);
  const [assignRows, eventRows] = await Promise.all([
    prisma.assetAssignment.findMany({ where: { tenantId: T, assetId: id }, include: { asset: { include: { category: true } } }, orderBy: { issuedAt: "desc" } }),
    prisma.assetEvent.findMany({ where: { tenantId: T, assetId: id }, orderBy: [{ at: "desc" }, { id: "desc" }], take: 200 }),
  ]);
  const visible = (empId: string | null) => full || !empId || canSeeEmployeeAssets(ctx, empId);
  const assignments = await assignmentViews(T, assignRows.filter((a) => visible(a.employeeId)));
  const evs = eventRows.filter((e) => (full ? true : e.employeeId ? visible(e.employeeId) : e.type !== "EDITED" && e.type !== "ADDED"));
  const [who, users] = await Promise.all([people(T, evs.map((e) => e.employeeId)), userNames(T, evs.map((e) => e.byUserId))]);
  const events: AssetEventView[] = evs.map((e) => {
    const p = e.employeeId ? (who.get(e.employeeId) ?? unknownPerson(e.employeeId)) : null;
    return {
      id: e.id,
      type: e.type,
      at: e.at.toISOString(),
      by: e.byUserId ? (users.get(e.byUserId) ?? null) : null,
      employee: p ? { id: p.id, name: p.name } : null,
      title: EVENT_TITLE[e.type](p?.name ?? null),
      note: e.note,
    };
  });
  return ok({
    ...item,
    notes: full ? row.notes : null,
    retiredAt: row.retiredAt?.toISOString() ?? null,
    retiredReason: row.retiredReason,
    createdAt: row.createdAt.toISOString(),
    assignments,
    events,
    canManage: canManageAssets(ctx),
  });
}

// ─── Add and edit ──────────────────────────────────────────────────────────

/** "₹ 85,000.50" or 85000.5 → paise. */
const zOptRupees = z.preprocess(
  (v) => {
    if (v === null || v === undefined) return null;
    const t = typeof v === "string" ? v.replace(/[₹,\s]/g, "") : v;
    if (t === "") return null;
    return Math.round(Number(t) * 100);
  },
  z.number({ error: "Enter the cost in rupees, e.g. 85000" }).int().min(0, "Cost can't be negative").max(2_000_000_000, "Cost is too large for one asset").nullable(),
);

const assetSchema = z
  .object({
    categoryId: zReq("a category", 40),
    tag: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() || null : (v ?? null)), z.string().regex(/^[A-Z0-9][A-Z0-9\-/]{1,29}$/, "Use letters, numbers and - / only, e.g. LAP-0042").nullable()),
    name: zReq("a name", 120),
    serialNumber: zOpt(80),
    make: zOpt(60),
    model: zOpt(80),
    purchaseDate: zOptDate("purchase date"),
    purchaseCost: zOptRupees,
    warrantyEnd: zOptDate("warranty end date"),
    condition: z.enum(ASSET_CONDITIONS).default("GOOD"),
    branchId: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(40).nullable()),
    locationNote: zOpt(120),
    notes: zOpt(1000),
  })
  .refine((v) => !v.purchaseDate || !v.warrantyEnd || v.warrantyEnd >= v.purchaseDate, { message: "Warranty can't end before the purchase date.", path: ["warrantyEnd"] });
export type AssetInput = Partial<z.input<typeof assetSchema>>;

/** Next free tag for a prefix: LAP-0001, LAP-0002 … */
export async function nextTag(tenantId: string, prefix: string, db: Db = prisma): Promise<string> {
  const rows = await db.asset.findMany({ where: { tenantId, tag: { startsWith: `${prefix}-` } }, select: { tag: true } });
  const max = rows.reduce((m, r) => {
    const n = Number(r.tag.slice(prefix.length + 1));
    return Number.isInteger(n) && n > m ? n : m;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

async function checkRefs(ctx: AppContext, d: z.output<typeof assetSchema>, excludeId?: string) {
  const T = ctx.tenant.id;
  const cat = await prisma.assetCategory.findFirst({ where: { id: d.categoryId, tenantId: T } });
  if (!cat) return { error: fail(400, "Pick a category.", { categoryId: ["Pick a category."] }) };
  if (d.branchId && !(await prisma.branch.findFirst({ where: { id: d.branchId, tenantId: T }, select: { id: true } })))
    return { error: fail(400, "Pick a branch from the list.", { branchId: ["Pick a branch from the list."] }) };
  if (d.serialNumber) {
    const dup = await prisma.asset.findFirst({
      where: { tenantId: T, categoryId: cat.id, serialNumber: { equals: d.serialNumber, mode: "insensitive" }, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { tag: true },
    });
    if (dup) return { error: fail(409, `${dup.tag} already has this serial number.`, { serialNumber: [`Already used by ${dup.tag}.`] }) };
  }
  return { cat };
}

const snapshot = (a: { tag: string; name: string; categoryId: string; serialNumber: string | null; make: string | null; model: string | null; purchaseDate: Date | null; purchaseCostPaise: number | null; warrantyEnd: Date | null; condition: AssetCondition; branchId: string | null; locationNote: string | null; notes: string | null }) => ({
  tag: a.tag,
  name: a.name,
  categoryId: a.categoryId,
  serialNumber: a.serialNumber,
  make: a.make,
  model: a.model,
  purchaseDate: dateKey(a.purchaseDate),
  purchaseCostPaise: a.purchaseCostPaise,
  warrantyEnd: dateKey(a.warrantyEnd),
  condition: a.condition,
  branchId: a.branchId,
  locationNote: a.locationNote,
  notes: a.notes,
});

export async function createAsset(ctx: AppContext, input: AssetInput): Promise<Result<{ id: string; tag: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(assetSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const refs = await checkRefs(ctx, d);
  if ("error" in refs) return refs.error!;
  const T = ctx.tenant.id;
  try {
    const row = await prisma.$transaction(async (tx) => {
      const tag = d.tag ?? (await nextTag(T, refs.cat.code, tx));
      const a = await tx.asset.create({
        data: {
          tenantId: T, tag, categoryId: d.categoryId, name: d.name, serialNumber: d.serialNumber, make: d.make, model: d.model,
          purchaseDate: d.purchaseDate, purchaseCostPaise: d.purchaseCost, warrantyEnd: d.warrantyEnd, condition: d.condition,
          branchId: d.branchId, locationNote: d.locationNote, notes: d.notes, status: "IN_STOCK",
        },
      });
      await tx.assetEvent.create({ data: { tenantId: T, assetId: a.id, type: "ADDED", byUserId: ctx.user.id, details: { condition: d.condition } } });
      return a;
    });
    await writeAudit(ctx, "assets.create", "Asset", row.id, { after: snapshot(row) });
    return ok({ id: row.id, tag: row.tag }, `${row.tag} added to the register.`);
  } catch (e) {
    return prismaFailure(e, "asset");
  }
}

export async function updateAsset(ctx: AppContext, id: string, input: AssetInput): Promise<Result<{ id: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(assetSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  const before = await prisma.asset.findFirst({ where: { id, tenantId: T } });
  if (!before) return fail(404, NOT_FOUND);
  if (before.status === "RETIRED") return fail(409, "Retired assets keep their history and can't be edited.");
  const refs = await checkRefs(ctx, d, id);
  if ("error" in refs) return refs.error!;
  try {
    const after = await prisma.$transaction(async (tx) => {
      const a = await tx.asset.update({
        where: { id },
        data: {
          tag: d.tag ?? before.tag, categoryId: d.categoryId, name: d.name, serialNumber: d.serialNumber, make: d.make, model: d.model,
          purchaseDate: d.purchaseDate, purchaseCostPaise: d.purchaseCost, warrantyEnd: d.warrantyEnd, condition: d.condition,
          branchId: d.branchId, locationNote: d.locationNote, notes: d.notes,
        },
      });
      const b = snapshot(before);
      const n = snapshot(a);
      const changed = (Object.keys(n) as (keyof typeof n)[]).filter((k) => JSON.stringify(b[k]) !== JSON.stringify(n[k]));
      if (changed.length) {
        const note = changed.includes("condition") ? `Condition ${ASSET_CONDITION_LABEL[before.condition].toLowerCase()} → ${ASSET_CONDITION_LABEL[a.condition].toLowerCase()}` : null;
        await tx.assetEvent.create({ data: { tenantId: T, assetId: id, type: "EDITED", byUserId: ctx.user.id, note, details: { changed } } });
      }
      return a;
    });
    await writeAudit(ctx, "assets.update", "Asset", id, { before: snapshot(before), after: snapshot(after) });
    return ok({ id }, `${after.tag} saved.`);
  } catch (e) {
    return prismaFailure(e, "asset");
  }
}

/** Branch and employee pickers for the asset forms. */
export async function assetFormOptions(ctx: AppContext): Promise<Result<{ branches: { id: string; name: string }[]; categories: { id: string; code: string; name: string; isActive: boolean }[] }>> {
  if (!canViewRegister(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const [branches, categories] = await Promise.all([
    prisma.branch.findMany({ where: { tenantId: T, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.assetCategory.findMany({ where: { tenantId: T }, select: { id: true, code: true, name: true, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
  ]);
  return ok({ branches, categories });
}

export type { AssetPerson };
