import { getContext } from "@/lib/auth/session";
import { jsonError, xlsxResponse } from "@/lib/excel/http";
import { contractRegisters } from "@/lib/services/contractors/registers";

export const dynamic = "force-dynamic";

/** Form XIII, XVI and XVII for a contractor's month, as one Excel file. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; month: string }> }) {
  const ctx = await getContext();
  if (!ctx) return jsonError("You're signed out. Sign in again and retry.", 401);
  const { id, month } = await params;
  const r = await contractRegisters(ctx, id, month);
  if (!r.ok) return jsonError(r.error, r.status);
  return xlsxResponse(r.data.file, r.data.name);
}
