import { authed } from "@/lib/api/auth";
import { ApiError, ok } from "@/lib/api/http";
import { SELFIE_MAX_BYTES, SelfieError, saveSelfie } from "@/lib/services/attendance/selfies";

export const runtime = "nodejs";

const selfieError = (e: SelfieError) =>
  Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers: { "Cache-Control": "no-store" } });

async function readPhoto(req: Request): Promise<{ bytes: Uint8Array; capturedAt: string | null }> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > SELFIE_MAX_BYTES + 64_000) throw new SelfieError(413, "validation_failed", "The selfie is too large. It can be at most 1.5 MB.");
  const type = req.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new ApiError(400, "bad_request", "Send the photo as the form field \"file\".");
    }
    const file = form.get("file");
    if (!(file instanceof Blob)) throw new ApiError(400, "bad_request", "Send the photo as the form field \"file\".");
    if (file.size > SELFIE_MAX_BYTES) throw new SelfieError(413, "validation_failed", "The selfie is too large. It can be at most 1.5 MB.");
    const capturedAt = form.get("capturedAt");
    return { bytes: new Uint8Array(await file.arrayBuffer()), capturedAt: typeof capturedAt === "string" ? capturedAt : null };
  }
  if (type.startsWith("image/") || type === "application/octet-stream") {
    const buf = new Uint8Array(await req.arrayBuffer());
    return { bytes: buf, capturedAt: req.headers.get("x-captured-at") };
  }
  throw new ApiError(415, "bad_request", "Send the photo as multipart/form-data (field \"file\") or as an image body.");
}

// POST /api/v1/attendance/selfies: upload the selfie for a phone punch. Answers 201 { selfieId, expiresAt };
// send selfieId as selfieDocumentId with the punch within 15 minutes. 413 too large, 422 not a photo, 429 too many unused.
export const POST = authed(null, async (req, { ctx }) => {
  try {
    const photo = await readPhoto(req);
    const saved = await saveSelfie(ctx, photo);
    return ok(saved, undefined, { status: 201 });
  } catch (e) {
    if (e instanceof SelfieError) return selfieError(e);
    throw e;
  }
});
