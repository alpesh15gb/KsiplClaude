import { saveImport } from "@/lib/services/employee-sheet";
import { json, jsonError, readUpload, withContext } from "@/lib/excel/http";

// Saves one chunk of rows (row numbers from the check), re-checking the file first.
export async function POST(request: Request) {
  return withContext(async (ctx) => {
    const up = await readUpload(request);
    if (up instanceof Response) return up;
    let rows: number[];
    try {
      rows = JSON.parse(String(up.form.get("rows") ?? "[]"));
    } catch {
      return jsonError("The rows to save were missing. Check the sheet again.");
    }
    if (!Array.isArray(rows) || !rows.every((r) => Number.isInteger(r) && r > 0)) return jsonError("The rows to save were missing. Check the sheet again.");
    return json({ ok: true, result: await saveImport(ctx, up.buf, up.name, rows) });
  });
}
