import { getContext } from "@/lib/auth/session";
import { RECEIPT_MAX_BYTES, submitClaim } from "@/lib/services/expenses";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Multipart: an expense claim with an optional bill (field "file"). */
export async function POST(request: Request) {
  const ctx = await getContext();
  if (!ctx) return json({ ok: false, error: "You're signed out. Sign in again and retry." }, 401);
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > RECEIPT_MAX_BYTES + 64 * 1024) return json({ ok: false, error: "The bill is too large. It can be at most 5 MB." }, 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: "Couldn't read the claim. Please try again." }, 400);
  }
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const file = form.get("file");
  const bill = file instanceof File && file.size > 0 ? file : null;
  if (bill && bill.size > RECEIPT_MAX_BYTES) return json({ ok: false, error: "The bill is too large. It can be at most 5 MB.", fieldErrors: { file: ["At most 5 MB"] } }, 413);
  try {
    const r = await submitClaim(
      ctx,
      { employeeId: str("employeeId"), projectId: str("projectId"), category: str("category"), spentOn: str("spentOn"), amount: str("amount"), description: str("description") ?? "", advanceId: str("advanceId") },
      bill ? { name: bill.name, bytes: new Uint8Array(await bill.arrayBuffer()) } : null,
    );
    return json(r, r.ok ? 200 : r.status);
  } catch (e) {
    console.error("expense claim failed", e);
    return json({ ok: false, error: "Couldn't save the claim. Please try again." }, 500);
  }
}
