import { getContext } from "@/lib/auth/session";
import { run } from "@/lib/services/tasks/result";
import { QS_FILE_MAX_BYTES, uploadAttachment } from "@/lib/services/tasks/qs-more";

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const TOO_BIG = "The file is too large. It can be at most 10 MB.";

/** Multipart upload of one file (field "file", plus "itemId" and an optional "note") onto a QS register item. */
export async function POST(request: Request) {
  const ctx = await getContext();
  if (!ctx) return json({ ok: false, error: "You're signed out. Sign in again and retry." }, 401);
  if (Number(request.headers.get("content-length") ?? 0) > QS_FILE_MAX_BYTES + 64 * 1024) return json({ ok: false, error: TOO_BIG }, 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: "Couldn't read the upload. Please try again." }, 400);
  }
  const file = form.get("file");
  const itemId = form.get("itemId");
  const note = form.get("note");
  if (!(file instanceof File)) return json({ ok: false, error: "Choose a file to upload." }, 400);
  if (typeof itemId !== "string" || !itemId || itemId.length > 40) return json({ ok: false, error: "We couldn't find that item." }, 400);
  if (file.size > QS_FILE_MAX_BYTES) return json({ ok: false, error: TOO_BIG }, 413);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = await run(() => uploadAttachment(ctx, itemId, { name: file.name, bytes }, typeof note === "string" ? note : null), "File added.");
    return json(r, r.ok ? 200 : r.status);
  } catch (e) {
    console.error("qs file upload failed", e);
    return json({ ok: false, error: "Couldn't save the file. Please try again." }, 500);
  }
}
