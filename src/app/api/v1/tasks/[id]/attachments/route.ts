import { z } from "zod";
import { ApiError, ok, zodFields } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { addAttachment } from "@/lib/services/tasks/tasks";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { attachmentUrl, call, validation } from "@/app/api/v1/tasks/_lib/api";
import { TASK_ATTACHMENT_PURPOSES, TaskAttachmentJsonRequestSchema, type TaskAttachment } from "@/shared/tasks";

export const runtime = "nodejs";

const MAX_FILE = 10 * 1024 * 1024;
/** Multipart overhead and base64 (4/3) on top of the 10 MB file limit. */
const MAX_MULTIPART = MAX_FILE + 512 * 1024;
const MAX_JSON = Math.ceil((MAX_FILE * 4) / 3) + 64 * 1024;

const flag = z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : v), z.enum(["true", "false", "1", "0"]).optional()).transform((v) => v === "true" || v === "1");
const num = (min: number, max: number) => z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : Number(v)), z.number().min(min).max(max).optional());
const MultipartMetaSchema = z.object({
  purpose: z.preprocess((v) => v || undefined, z.enum(TASK_ATTACHMENT_PURPOSES).default("REFERENCE")),
  capturedAt: z.preprocess((v) => v || undefined, z.iso.datetime({ offset: true }).optional()),
  lat: num(-90, 90),
  lng: num(-180, 180),
  fromCamera: flag,
});

type Upload = { name: string; type: string; bytes: Uint8Array; purpose: "REFERENCE" | "PROOF"; capturedAt: string | null; gpsLat: number | null; gpsLng: number | null; fromCamera: boolean };

const tooLarge = () => validation("file", "Files can be at most 10 MB.");

async function readMultipart(req: Request): Promise<Upload> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_MULTIPART) throw tooLarge();
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new ApiError(400, "bad_request", "The upload isn't valid multipart form data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw validation("file", "Attach the file in the \"file\" field.");
  if (file.size > MAX_FILE) throw tooLarge();
  const meta = MultipartMetaSchema.safeParse(Object.fromEntries([...form.entries()].filter(([k, v]) => k !== "file" && typeof v === "string")));
  if (!meta.success) throw new ApiError(422, "validation_failed", "Some details need fixing. Check the highlighted fields.", zodFields(meta.error));
  return {
    name: file.name || "file",
    type: file.type || "application/octet-stream",
    bytes: new Uint8Array(await file.arrayBuffer()),
    purpose: meta.data.purpose,
    capturedAt: meta.data.capturedAt ?? null,
    gpsLat: meta.data.lat ?? null,
    gpsLng: meta.data.lng ?? null,
    fromCamera: meta.data.fromCamera,
  };
}

async function readJson(req: Request): Promise<Upload> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_JSON) throw tooLarge();
  const text = await req.text();
  if (text.length > MAX_JSON) throw tooLarge();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ApiError(400, "bad_request", "The request body isn't valid JSON.");
  }
  const parsed = TaskAttachmentJsonRequestSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(422, "validation_failed", "Some details need fixing. Check the highlighted fields.", zodFields(parsed.error));
  const b64 = parsed.data.dataBase64.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(b64)) throw validation("dataBase64", "The file data isn't valid base64.");
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  if (!bytes.byteLength) throw validation("dataBase64", "The file is empty.");
  return {
    name: parsed.data.fileName,
    type: parsed.data.mimeType,
    bytes,
    purpose: parsed.data.purpose,
    capturedAt: parsed.data.capturedAt ?? null,
    gpsLat: parsed.data.lat ?? null,
    gpsLng: parsed.data.lng ?? null,
    fromCamera: parsed.data.fromCamera,
  };
}

// POST /api/v1/tasks/:id/attachments: upload a photo or file (max 10 MB, 10
// per task). multipart/form-data: file + purpose (REFERENCE|PROOF) + capturedAt
// + lat + lng + fromCamera. Fallback: JSON {fileName, mimeType, dataBase64, ...}.
// Proof photos must come from the camera when the company setting says so. 201.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  let up: Upload;
  if (ct.startsWith("multipart/form-data")) up = await readMultipart(req);
  else if (ct.startsWith("application/json") || ct === "") up = await readJson(req);
  else throw new ApiError(400, "bad_request", "Send multipart/form-data (preferred) or JSON with dataBase64.");

  if (up.purpose === "PROOF" && up.type.startsWith("image/") && !up.fromCamera) {
    const settings = await getTaskSettings(ctx.tenant.id);
    if (settings.proofCameraOnly) throw validation("fromCamera", "Proof photos must be taken with the camera, not picked from the gallery.");
  }
  const a = await call(() => addAttachment(ctx, params.id, up));
  const attachment: TaskAttachment = {
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    purpose: a.purpose,
    capturedAt: up.capturedAt ? new Date(up.capturedAt).toISOString() : null,
    lat: up.gpsLat,
    lng: up.gpsLng,
    fromCamera: up.fromCamera,
    uploadedById: ctx.employee?.id ?? null,
    commentId: null,
    createdAt: new Date().toISOString(),
    url: attachmentUrl(params.id, a.id),
  };
  return ok({ attachment, message: "File attached." }, undefined, { status: 201 });
});
