"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import { createCategory, updateCategory, type CategoryInput } from "@/lib/services/assets/categories";
import { createAsset, updateAsset, type AssetInput } from "@/lib/services/assets/register";
import {
  changeAssetStatus,
  inStockFor,
  issueAsset,
  returnAsset,
  searchIssuees,
  type IssueInput,
  type ReturnInput,
  type StatusActionInput,
} from "@/lib/services/assets/assignments";
import { closeAssetRequest, createAssetRequest, withdrawAssetRequest } from "@/lib/services/assets/requests";
import type { AssetRequestBody } from "@/shared/assets";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>, revalidate = true): Promise<Result<T>> {
  try {
    const ctx = await assertPermission();
    const res = await fn(ctx);
    if (res.ok && revalidate) {
      revalidatePath("/assets", "layout");
      revalidatePath("/approvals");
    }
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("assets action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

// Each service checks the permission itself (assets.manage / assets.self).
export async function createAssetAction(input: AssetInput) {
  return run((ctx) => createAsset(ctx, input));
}
export async function updateAssetAction(id: string, input: AssetInput) {
  return run((ctx) => updateAsset(ctx, id, input));
}
export async function issueAssetAction(id: string, input: IssueInput) {
  return run((ctx) => issueAsset(ctx, id, input));
}
export async function returnAssetAction(id: string, input: ReturnInput) {
  return run((ctx) => returnAsset(ctx, id, input));
}
export async function changeAssetStatusAction(id: string, input: StatusActionInput) {
  return run((ctx) => changeAssetStatus(ctx, id, input));
}
export async function searchIssueesAction(q: string) {
  return run((ctx) => searchIssuees(ctx, q), false);
}
export async function inStockForAction(categoryId: string | null) {
  return run((ctx) => inStockFor(ctx, categoryId), false);
}
export async function createCategoryAction(input: CategoryInput) {
  return run((ctx) => createCategory(ctx, input));
}
export async function updateCategoryAction(id: string, input: CategoryInput) {
  return run((ctx) => updateCategory(ctx, id, input));
}
export async function requestAssetAction(input: AssetRequestBody) {
  return run((ctx) => createAssetRequest(ctx, input));
}
export async function withdrawAssetRequestAction(id: string) {
  return run((ctx) => withdrawAssetRequest(ctx, id));
}
export async function closeAssetRequestAction(id: string, reason: string) {
  return run((ctx) => closeAssetRequest(ctx, id, reason));
}
