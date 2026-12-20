import "server-only";
import { AuthError, getContext, type AppContext } from "@/lib/auth/session";
import { SheetError } from "@/lib/services/employee-sheet";

// The proxy buffers request bodies up to 10 MB; keep uploads under that.
export const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const istStamp = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export function xlsxResponse(file: Buffer, name: string) {
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": XLSX_TYPE,
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const jsonError = (error: string, status = 400) => json({ ok: false, error }, status);

/** Reads the uploaded sheet from a multipart form (field "file"). */
export async function readUpload(request: Request): Promise<{ buf: Buffer; name: string; form: FormData } | Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("The upload didn't arrive. Try again.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError("Choose a sheet to upload.");
  if (file.size > MAX_UPLOAD_BYTES) return jsonError("This file is over 9 MB. Split it into smaller sheets.");
  if (!file.size) return jsonError("This file is empty.");
  return { buf: Buffer.from(await file.arrayBuffer()), name: file.name || "sheet.xlsx", form };
}

/** Runs a handler with the signed-in context, turning known errors into plain messages. */
export async function withContext(run: (ctx: AppContext) => Promise<Response>): Promise<Response> {
  const ctx = await getContext();
  if (!ctx) return jsonError("Your session ended. Sign in again.", 401);
  try {
    return await run(ctx);
  } catch (e) {
    if (e instanceof AuthError) return jsonError(e.message, e.status);
    if (e instanceof SheetError) return jsonError(e.message, 422);
    console.error("[employee-sheet]", e);
    return jsonError("Something went wrong reading this sheet. Try again, or start from a fresh template.", 500);
  }
}

export { json };
