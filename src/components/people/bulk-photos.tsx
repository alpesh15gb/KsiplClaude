"use client";
// Bulk photo upload: pick many photos (or a whole folder) named by employee code, check the matches, upload.
import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FolderOpen, ImagePlus, Upload, XCircle } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { matchPhotoFile } from "@/shared/photo-match";
import { shrinkPhoto, uploadPhoto } from "./photo-tools";

type Person = { id: string; code: string; biometricCode: string | null; name: string; designation: string | null; branch: string | null; hasPhoto: boolean; photoUrl: string | null };
type Item = { key: string; file: File; preview: string; personId: string | null; state: "ready" | "uploading" | "done" | "failed" | "skipped"; error?: string };

const IMAGE = /\.(jpe?g|png|webp|heic|heif)$/i;

export function BulkPhotos({ roster }: { roster: Person[] }) {
  const router = useRouter();
  const byId = React.useMemo(() => new Map(roster.map((p) => [p.id, p])), [roster]);
  const [items, setItems] = React.useState<Item[]>([]);
  const [replace, setReplace] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const filesRef = React.useRef<HTMLInputElement>(null);
  const folderRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.preview)), [items]);

  function add(list: FileList | null) {
    if (!list) return;
    const next: Item[] = [];
    for (const f of Array.from(list)) {
      if (!IMAGE.test(f.name) && !f.type.startsWith("image/")) continue;
      next.push({ key: `${f.name}-${f.size}-${f.lastModified}`, file: f, preview: URL.createObjectURL(f), personId: matchPhotoFile(f.name, roster), state: "ready" });
    }
    setItems((cur) => {
      const seen = new Set(cur.map((c) => c.key));
      return [...cur, ...next.filter((n) => !seen.has(n.key))];
    });
  }

  const matched = items.filter((i) => i.personId);
  const unmatched = items.filter((i) => !i.personId);
  // The same person twice: keep the last file only.
  const dupes = new Set<string>();
  {
    const seen = new Set<string>();
    for (const i of [...matched].reverse()) {
      if (seen.has(i.personId!)) dupes.add(i.key);
      seen.add(i.personId!);
    }
  }
  const todo = matched.filter((i) => !dupes.has(i.key) && i.state === "ready" && (replace || !byId.get(i.personId!)?.hasPhoto));

  async function run() {
    setRunning(true);
    let done = 0;
    let failed = 0;
    for (const it of todo) {
      setItems((cur) => cur.map((c) => (c.key === it.key ? { ...c, state: "uploading" } : c)));
      try {
        const blob = await shrinkPhoto(it.file);
        await uploadPhoto(it.personId!, blob, true);
        done++;
        setItems((cur) => cur.map((c) => (c.key === it.key ? { ...c, state: "done" } : c)));
      } catch (e) {
        failed++;
        const error = e instanceof Error ? e.message : "Didn't upload.";
        setItems((cur) => cur.map((c) => (c.key === it.key ? { ...c, state: "failed", error } : c)));
      }
    }
    setRunning(false);
    if (done) toast.success(`${done} ${done === 1 ? "photo" : "photos"} saved.`);
    if (failed) toast.error(`${failed} ${failed === 1 ? "photo" : "photos"} didn't upload. See the list.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody className="flex flex-col gap-3">
          <p className="text-sm">
            Name each photo with the person&apos;s <strong>employee code</strong> or <strong>machine ID</strong>, like <span className="tnum">EMP0012.jpg</span> or{" "}
            <span className="tnum">EMP0012 Ramesh.jpg</span>. If you have a zip file, unzip it first, then pick the folder.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => filesRef.current?.click()} disabled={running}>
              <ImagePlus /> Choose photos
            </Button>
            <Button variant="secondary" onClick={() => folderRef.current?.click()} disabled={running}>
              <FolderOpen /> Choose a folder
            </Button>
          </div>
          <input ref={filesRef} type="file" multiple accept="image/*" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          <input
            ref={folderRef}
            type="file"
            multiple
            className="hidden"
            // Folder picking is a non-standard attribute that every current browser supports.
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => { add(e.target.files); e.target.value = ""; }}
          />
          <p className="text-xs text-fg-muted">Each photo is cropped to a square and made small in your browser before it uploads.</p>
        </CardBody>
      </Card>

      {items.length > 0 && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <span className="tnum font-semibold">{matched.length - dupes.size}</span> matched
                {unmatched.length ? <>, <span className="tnum font-semibold text-danger">{unmatched.length}</span> with no matching code</> : null}
                {dupes.size ? <>, <span className="tnum">{dupes.size}</span> repeated (the last one is used)</> : null}
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="size-4" />
                Replace photos people already have
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={run} disabled={running || !todo.length}>
                <Upload /> {running ? "Uploading…" : `Upload ${todo.length} ${todo.length === 1 ? "photo" : "photos"}`}
              </Button>
              <Button variant="ghost" onClick={() => setItems([])} disabled={running}>Clear the list</Button>
            </div>
            <ul className="divide-y divide-border">
              {items.map((it) => {
                const p = it.personId ? byId.get(it.personId) : undefined;
                const skipped = it.state === "ready" && p && !dupes.has(it.key) && p.hasPhoto && !replace;
                return (
                  <li key={it.key} className="flex items-center gap-3 py-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={it.preview} alt="" className="size-11 shrink-0 rounded-full object-cover" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p ? `${p.name} · ${p.code}` : "No one has this code"}</p>
                      <p className="truncate text-xs text-fg-muted">
                        {it.file.name}
                        {p?.designation ? ` · ${p.designation}` : ""}
                        {p?.branch ? ` · ${p.branch}` : ""}
                      </p>
                    </div>
                    {p?.hasPhoto && <Avatar name={p.name} src={p.photoUrl} size={32} className="shrink-0 opacity-70" />}
                    <span className="w-36 shrink-0 text-right text-xs">
                      {!p ? <span className="inline-flex items-center gap-1 text-danger"><XCircle className="size-4" aria-hidden /> Rename the file</span>
                        : dupes.has(it.key) ? <span className="text-fg-muted">Repeated, not used</span>
                        : it.state === "done" ? <span className="inline-flex items-center gap-1 text-success"><CheckCircle2 className="size-4" aria-hidden /> Saved</span>
                        : it.state === "uploading" ? <span className="text-fg-muted">Uploading…</span>
                        : it.state === "failed" ? <span className="text-danger">{it.error}</span>
                        : skipped ? <span className="text-fg-muted">Has a photo, kept</span>
                        : <span className="text-fg-muted">Ready</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
