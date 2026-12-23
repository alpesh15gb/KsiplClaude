"use client";
// HR's photo panel on a profile: take or choose a photo, use a recent punch selfie, or remove the photo.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, ImagePlus, Trash2, Upload } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { shrinkPhoto, uploadPhoto } from "./photo-tools";

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

export function PhotoManager({
  employeeId, name, photoUrl, selfies,
}: {
  employeeId: string;
  name: string;
  photoUrl: string | null;
  /** Recent punch selfies (only for HR who may see them). */
  selfies: { id: string; takenAt: string; url: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [current, setCurrent] = React.useState(photoUrl);
  const camRef = React.useRef<HTMLInputElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  // When the page reloads with a new photo, show it (React's "adjust state when a prop changes" pattern).
  const [seen, setSeen] = React.useState(photoUrl);
  if (seen !== photoUrl) {
    setSeen(photoUrl);
    setCurrent(photoUrl);
  }

  const done = (url: string | null, message: string) => {
    setCurrent(url);
    toast.success(message);
    router.refresh();
  };

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("upload");
    try {
      const blob = await shrinkPhoto(file);
      done(await uploadPhoto(employeeId, blob), `Photo saved for ${name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The photo didn't upload. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function pickSelfie(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`/people/photos/${encodeURIComponent(employeeId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ selfieId: id }) });
      const body = (await res.json().catch(() => null)) as { data?: { photoUrl: string }; error?: string } | null;
      if (!res.ok || !body?.data) throw new Error(body?.error ?? "That didn't work. Try again.");
      done(body.data.photoUrl, `Selfie saved as ${name}'s photo.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remove");
    try {
      const res = await fetch(`/people/photos/${encodeURIComponent(employeeId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "That didn't work. Try again.");
      done(null, "Photo removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="secondary">
          <Camera /> {current ? "Change photo" : "Add photo"}
        </Button>
      </SheetTrigger>
      <SheetContent title="Profile photo" description={`${name}'s photo shows across the app, on reports and on the monthly photo sheet.`}>
        <div className="flex flex-col items-center gap-4">
          <Avatar name={name} src={current} size={140} />
          <div className="grid w-full gap-2 sm:grid-cols-2">
            <Button onClick={() => camRef.current?.click()} disabled={!!busy}>
              <Camera /> Take photo
            </Button>
            <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={!!busy}>
              <Upload /> Choose a file
            </Button>
          </div>
          <input ref={camRef} type="file" accept="image/*" capture="user" className="hidden" onChange={onFile} />
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onFile} />
          <p className="text-center text-xs text-fg-muted">
            {busy === "upload" ? "Saving the photo…" : "A clear, front-facing photo works best. It's cropped to a square."}
          </p>
        </div>

        {selfies.length > 0 && (
          <div className="mt-6">
            <h3 className="mb-1 text-sm font-semibold">Use a recent punch selfie</h3>
            <p className="mb-3 text-xs text-fg-muted">From {name}&apos;s phone punches. Pick the clearest one.</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {selfies.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={!!busy}
                  onClick={() => pickSelfie(s.id)}
                  className="group flex flex-col items-center gap-1 rounded-[8px] border border-border p-1.5 text-[11px] text-fg-muted hover:border-primary disabled:opacity-60"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.url} alt={`Selfie from ${fmtWhen(s.takenAt)}`} className="aspect-square w-full rounded-[6px] object-cover" loading="lazy" />
                  <span>{busy === s.id ? "Saving…" : fmtWhen(s.takenAt)}</span>
                  <span className="inline-flex items-center gap-1 text-primary opacity-0 group-hover:opacity-100">
                    <ImagePlus className="size-3" aria-hidden /> Use
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {current && (
          <div className="mt-6 border-t border-border pt-4">
            <Button variant="ghost" onClick={remove} disabled={!!busy}>
              <Trash2 /> {busy === "remove" ? "Removing…" : "Remove photo"}
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
