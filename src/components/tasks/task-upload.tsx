"use client";

// Photo and file uploads for tasks: photos are shrunk on the device (longest
// side 1600 px, JPEG) before they leave the phone, proof photos carry the
// capture time and, when the phone allows, its location (spec §7.3, §7.5 C).
import * as React from "react";
import { Camera, FileText, Loader2, Paperclip } from "lucide-react";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { uploadAttachmentAction } from "@/app/(app)/tasks/actions";

export type UploadedFile = { id: string; fileName: string; mimeType: string; sizeBytes?: number; purpose: string };

const MAX_SIDE = 1600;
/** Server actions take up to 1 MB; stay under it with room for the form fields. */
export const MAX_UPLOAD_BYTES = 950 * 1024;
const ACCEPT_FILES = "image/*,application/pdf,.xls,.xlsx,.doc,.docx,.dwg";

export const isImage = (mime: string) => /^image\/(jpeg|png|webp|gif)$/.test(mime);

async function loadImage(file: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("unreadable"));
      i.src = url;
    });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** Resizes a photo to ≤1600 px on the long side and re-encodes it as JPEG under the upload limit. */
export async function compressImage(file: File): Promise<File> {
  const img = await loadImage(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.w, img.h));
    const w = Math.max(1, Math.round(img.w * scale));
    const h = Math.max(1, Math.round(img.h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) return file;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, w, h);
    g.drawImage(img.src, 0, 0, w, h);
    let quality = 0.82;
    let blob: Blob | null = null;
    for (let i = 0; i < 5; i++) {
      blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (!blob || blob.size <= MAX_UPLOAD_BYTES) break;
      quality -= 0.14;
    }
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    img.close();
  }
}

/** Best-effort location for proof photos; never blocks the upload. */
export function currentPosition(timeoutMs = 8000): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        resolve({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6 });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

/** Prepares a file (compressing photos) and checks the size. Returns null with a toast when it can't go. */
export async function prepareFile(file: File): Promise<File | null> {
  let f = file;
  if (file.type.startsWith("image/") && file.type !== "image/gif") {
    try {
      f = await compressImage(file);
    } catch {
      f = file; // e.g. HEIC on a browser that can't decode it: send as is if small enough
    }
  }
  if (f.size > MAX_UPLOAD_BYTES) {
    toast.error(`${file.name} is too large. Files over 1 MB can't be uploaded here yet; attach a smaller copy.`);
    return null;
  }
  return f;
}

/** Uploads one prepared file to one or more tasks. */
export async function uploadToTasks(taskIds: string[], file: File, opts: { purpose?: "PROOF" | "REFERENCE"; gps?: { lat: number; lng: number } | null; fromCamera?: boolean } = {}) {
  const fd = new FormData();
  fd.set("taskIds", taskIds.join(","));
  fd.set("file", file);
  fd.set("purpose", opts.purpose ?? "REFERENCE");
  fd.set("capturedAt", new Date().toISOString());
  if (opts.gps) {
    fd.set("gpsLat", String(opts.gps.lat));
    fd.set("gpsLng", String(opts.gps.lng));
  }
  if (opts.fromCamera) fd.set("fromCamera", "1");
  return uploadAttachmentAction(fd);
}

/**
 * Upload buttons for one task: "Take photo" (camera, for proof) and "Attach
 * file". Uploads straight away and reports each saved file.
 */
export function TaskUploadButtons({
  taskId,
  purpose,
  cameraOnly,
  withLocation,
  onUploaded,
  compact,
  className,
}: {
  taskId: string;
  purpose: "PROOF" | "REFERENCE";
  /** Proof from camera only (company setting): hides the file picker. */
  cameraOnly?: boolean;
  withLocation?: boolean;
  onUploaded: (f: UploadedFile) => void;
  compact?: boolean;
  className?: string;
}) {
  const camRef = React.useRef<HTMLInputElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  async function handle(files: FileList | null, fromCamera: boolean) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const gpsPromise = withLocation ? currentPosition() : Promise.resolve(null);
      for (const raw of Array.from(files).slice(0, 10)) {
        const f = await prepareFile(raw);
        if (!f) continue;
        const gps = await gpsPromise;
        const r = await uploadToTasks([taskId], f, { purpose, gps, fromCamera });
        if (!r.ok) {
          toast.error(r.error);
          break;
        }
        for (const a of r.data) onUploaded(a);
      }
    } finally {
      setBusy(false);
      if (camRef.current) camRef.current.value = "";
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const btn = cn(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-[6px] border border-dashed border-border bg-surface px-3.5 text-sm font-medium text-fg transition-colors hover:border-primary hover:text-primary lg:min-h-10",
    busy && "pointer-events-none opacity-60",
  );
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => handle(e.target.files, true)} />
      <input ref={fileRef} type="file" accept={purpose === "PROOF" ? "image/*,application/pdf" : ACCEPT_FILES} multiple className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => handle(e.target.files, false)} />
      <button type="button" className={btn} onClick={() => camRef.current?.click()} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}
        {busy ? "Uploading…" : purpose === "PROOF" ? "Take proof photo" : "Take photo"}
      </button>
      {!(cameraOnly && purpose === "PROOF") && (
        <button type="button" className={btn} onClick={() => fileRef.current?.click()} disabled={busy}>
          <Paperclip className="size-4" />
          {compact ? "File" : purpose === "PROOF" ? "Choose photo or file" : "Attach file"}
        </button>
      )}
    </div>
  );
}

/** Square thumbnail for an uploaded file (photo preview or file icon). */
export function FileThumb({ taskId, file, size = 72, className }: { taskId: string; file: { id: string; fileName: string; mimeType: string }; size?: number | "fill"; className?: string }) {
  const href = `/tasks/${taskId}/attachments/${file.id}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      title={file.fileName}
      style={size === "fill" ? undefined : { width: size, height: size }}
      className={cn("group relative block shrink-0 overflow-hidden rounded-[10px] border border-border bg-subtle", size === "fill" && "aspect-square w-full", className)}
    >
      {isImage(file.mimeType) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={href} alt={file.fileName} loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
      ) : (
        <span className="flex size-full flex-col items-center justify-center gap-1 px-1 text-fg-muted">
          <FileText className="size-6" aria-hidden />
          <span className="w-full truncate text-center text-[10px]">{file.fileName}</span>
        </span>
      )}
    </a>
  );
}
