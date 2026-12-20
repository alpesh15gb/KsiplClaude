import { checkImport } from "@/lib/services/employee-sheet";
import { json, readUpload, withContext } from "@/lib/excel/http";

// Checks every row of an uploaded sheet and says what saving would do. Saves nothing.
export async function POST(request: Request) {
  return withContext(async (ctx) => {
    const up = await readUpload(request);
    if (up instanceof Response) return up;
    return json({ ok: true, check: await checkImport(ctx, up.buf, up.name) });
  });
}
