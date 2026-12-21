import { getContext } from "@/lib/auth/session";
import { jsonError, xlsxResponse } from "@/lib/excel/http";
import { expensesWorkbook } from "@/lib/services/expenses/export";

export const dynamic = "force-dynamic";

/** Claims for a month (by date spent), site totals and open advances, as one Excel file. */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx) return jsonError("You're signed out. Sign in again and retry.", 401);
  const month = new URL(req.url).searchParams.get("month") ?? "";
  const r = await expensesWorkbook(ctx, month);
  if (!r.ok) return jsonError(r.error, r.status);
  return xlsxResponse(r.data.file, r.data.name);
}
