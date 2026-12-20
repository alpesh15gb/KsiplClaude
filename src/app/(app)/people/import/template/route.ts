import { buildTemplate } from "@/lib/services/employee-sheet";
import { istStamp, withContext, xlsxResponse } from "@/lib/excel/http";

// Blank import sheet with drop-downs filled from this company's master data.
export async function GET() {
  return withContext(async (ctx) => xlsxResponse(await buildTemplate(ctx), `employee-import-template-${istStamp()}.xlsx`));
}
