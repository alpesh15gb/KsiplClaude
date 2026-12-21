"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import { archiveDocument, decideDocument, editDocument } from "@/lib/services/documents";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission();
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/documents", "layout");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("documents action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

// Each service checks the permission itself and validates its input.
export async function verifyDocumentAction(id: string) {
  return run((ctx) => decideDocument(ctx, { id, decision: "VERIFY" }));
}
export async function rejectDocumentAction(id: string, reason: string) {
  return run((ctx) => decideDocument(ctx, { id, decision: "REJECT", reason }));
}
export async function editDocumentAction(id: string, v: Record<string, string>) {
  return run((ctx) => editDocument(ctx, { id, title: v.title ?? "", issuedOn: v.issuedOn, expiresOn: v.expiresOn, note: v.note }));
}
export async function archiveDocumentAction(id: string) {
  return run((ctx) => archiveDocument(ctx, id));
}
