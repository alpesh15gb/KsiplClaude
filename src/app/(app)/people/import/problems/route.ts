import { problemReport } from "@/lib/services/employee-sheet";
import { istStamp, readUpload, withContext, xlsxResponse } from "@/lib/excel/http";

// The uploaded sheet back, with each row's result and problems in front.
export async function POST(request: Request) {
  return withContext(async (ctx) => {
    const up = await readUpload(request);
    if (up instanceof Response) return up;
    return xlsxResponse(await problemReport(ctx, up.buf, up.name), `employee-import-problems-${istStamp()}.xlsx`);
  });
}
