import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { myTax, saveDeclaration } from "@/lib/services/payroll/outputs";
import { unwrap } from "@/lib/services/payroll/api-map";
import { TaxDeclarationInputSchema, type ApiTax } from "@/shared/payroll";

// GET /api/v1/payroll/tax: this year's regime, declarations, projection and regime comparison.
export const GET = authed("payroll.self", async (_req, { ctx }) => ok<ApiTax>(unwrap(await myTax(ctx)) as ApiTax));

// PUT /api/v1/payroll/tax: save the declaration (submit: true sends it to payroll). Returns the updated view.
export const PUT = authed("payroll.self", async (req, { ctx }) => {
  const body = await readBody(req, TaxDeclarationInputSchema);
  unwrap(await saveDeclaration(ctx, body));
  return ok<ApiTax>(unwrap(await myTax(ctx)) as ApiTax);
});
