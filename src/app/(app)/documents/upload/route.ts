import { getContext } from "@/lib/auth/session";
import { DOC_MAX_BYTES, uploadDocument } from "@/lib/services/documents";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Multipart upload of one employee document (field "file" plus the form fields). */
export async function POST(request: Request) {
  const ctx = await getContext();
  if (!ctx) return json({ ok: false, error: "You're signed out. Sign in again and retry." }, 401);
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > DOC_MAX_BYTES + 64 * 1024) return json({ ok: false, error: "The file is too large. It can be at most 5 MB." }, 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: "Couldn't read the upload. Please try again." }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return json({ ok: false, error: "Choose a file to upload.", fieldErrors: { file: ["Choose a file"] } }, 400);
  if (file.size > DOC_MAX_BYTES) return json({ ok: false, error: "The file is too large. It can be at most 5 MB.", fieldErrors: { file: ["At most 5 MB"] } }, 413);
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  try {
    const r = await uploadDocument(
      ctx,
      { employeeId: str("employeeId") ?? "", type: str("type") as never, title: str("title"), number: str("number"), issuedOn: str("issuedOn"), expiresOn: str("expiresOn"), note: str("note"), replaces: str("replaces") || undefined },
      { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
    );
    return json(r, r.ok ? 200 : r.status);
  } catch (e) {
    console.error("document upload failed", e);
    return json({ ok: false, error: "Couldn't save the document. Please try again." }, 500);
  }
}
