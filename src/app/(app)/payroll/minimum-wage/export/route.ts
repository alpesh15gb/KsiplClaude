import { getContext } from "@/lib/auth/session";
import { jsonError, xlsxResponse } from "@/lib/excel/http";
import { minimumWageWorkbook } from "@/lib/services/payroll/minimum-wage";

export const dynamic = "force-dynamic";

/** The minimum wage check for a month as an Excel file. */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx) return jsonError("You're signed out. Sign in again and retry.", 401);
  const month = new URL(req.url).searchParams.get("month") ?? "";
  const r = await minimumWageWorkbook(ctx, month);
  if (!r.ok) return jsonError(r.error, r.status);
  return xlsxResponse(r.data.file, r.data.name);
}
