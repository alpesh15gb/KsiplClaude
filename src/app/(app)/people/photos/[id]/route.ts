// /people/photos/{employeeId}: an employee's profile photo for the signed-in web app (session cookie).
//   GET     the photo, for anyone signed in to the company (like the directory); 404 when there is none
//   PUT     body = the image bytes (JPEG, PNG or WebP, at most 600 KB): sets or replaces it (HR, employee.manage)
//   POST    {"selfieId": "..."}: copies one of the person's punch selfies as the photo (HR with attendance.all)
//   DELETE  removes it
import { getContext } from "@/lib/auth/session";
import { PHOTO_MAX_BYTES, readPhoto, removePhoto, savePhoto, setSelfieAsPhoto } from "@/lib/services/employee-photos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const text = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: Request, { params }: Params) {
  const ctx = await getContext();
  if (!ctx) return text(401, "Sign in to see this photo.");
  const { id } = await params;
  const p = await readPhoto(ctx, id);
  if (!p) return text(404, "No photo.");
  const versioned = new URL(req.url).searchParams.get("v") === p.sha256.slice(0, 10);
  return new Response(Buffer.from(p.bytes), {
    status: 200,
    headers: {
      "content-type": p.mimeType,
      // A versioned address never changes its picture, so browsers may keep it; otherwise check often.
      "cache-control": versioned ? "private, max-age=2592000, immutable" : "private, max-age=60",
      etag: `"${p.sha256.slice(0, 16)}"`,
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
    },
  });
}

export async function PUT(req: Request, { params }: Params) {
  const ctx = await getContext();
  if (!ctx) return json(401, { error: "Sign in again." });
  const { id } = await params;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > PHOTO_MAX_BYTES) return json(413, { error: `That photo is too large. It can be at most ${Math.round(PHOTO_MAX_BYTES / 1000)} KB.` });
  const bytes = new Uint8Array(await req.arrayBuffer());
  const source = new URL(req.url).searchParams.get("source") === "bulk" ? "BULK" : "UPLOAD";
  const r = await savePhoto(ctx, id, bytes, { source });
  return r.ok ? json(200, { data: r.data }) : json(r.status, { error: r.error });
}

export async function POST(req: Request, { params }: Params) {
  const ctx = await getContext();
  if (!ctx) return json(401, { error: "Sign in again." });
  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { selfieId?: unknown } | null;
  if (!body || typeof body.selfieId !== "string") return json(400, { error: "Pick a selfie." });
  const r = await setSelfieAsPhoto(ctx, id, body.selfieId);
  return r.ok ? json(200, { data: r.data }) : json(r.status, { error: r.error });
}

export async function DELETE(_req: Request, { params }: Params) {
  const ctx = await getContext();
  if (!ctx) return json(401, { error: "Sign in again." });
  const { id } = await params;
  const r = await removePhoto(ctx, id);
  return r.ok ? json(200, { data: r.data }) : json(r.status, { error: r.error });
}
