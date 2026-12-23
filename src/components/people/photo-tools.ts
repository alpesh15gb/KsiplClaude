// Browser-side photo helpers: shrink any photo to a square JPEG before upload, so a 5 MB phone picture
// becomes about 40-80 KB and every avatar and print loads fast.
export const PHOTO_SIZE = 480;

/** Centre-crops to a square and scales to PHOTO_SIZE, as a JPEG. Turns the phone's sideways photos upright. */
export async function shrinkPhoto(file: Blob, size = PHOTO_SIZE): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(bmp.width, bmp.height);
  const sx = (bmp.width - side) / 2;
  // Faces sit in the upper part of a portrait photo, so take the square a little above the middle.
  const sy = bmp.height > bmp.width ? Math.max(0, (bmp.height - side) * 0.3) : (bmp.height - side) / 2;
  const out = Math.min(size, side);
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("This browser can't prepare the photo.");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, out, out);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, sx, sy, side, side, 0, 0, out, out);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("This browser can't prepare the photo.");
  return blob;
}

/** Uploads a prepared photo; returns the new address or throws with the server's message. */
export async function uploadPhoto(employeeId: string, blob: Blob, bulk = false): Promise<string> {
  const res = await fetch(`/people/photos/${encodeURIComponent(employeeId)}${bulk ? "?source=bulk" : ""}`, {
    method: "PUT",
    headers: { "content-type": blob.type || "image/jpeg" },
    body: blob,
  });
  const body = (await res.json().catch(() => null)) as { data?: { photoUrl: string }; error?: string } | null;
  if (!res.ok || !body?.data) throw new Error(body?.error ?? "The photo didn't upload. Try again.");
  return body.data.photoUrl;
}
