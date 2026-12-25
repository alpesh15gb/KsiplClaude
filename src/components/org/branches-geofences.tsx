"use client";

import * as React from "react";
import { LocateFixed, MapPin, Pencil, Plus, X } from "lucide-react";
import { EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { toast } from "@/components/ui/toaster";
import type { GeofenceView } from "@/lib/attendance/geofences";
import { CheckField, ConfirmAction, FormProvider, FormSection, TextField, useActionForm, type FormAction } from "./action-form";

/**
 * Punch locations (geofences) of one branch or one project site, shown under
 * the branch / project drawer. Phone punches inside any active location are
 * approved straight away.
 */
export function GeofencesPanel({
  owner,
  ownerName,
  fences,
  save,
  remove,
  suggestedCenter,
}: {
  owner: { branchId: string } | { projectId: string };
  ownerName: string;
  fences: GeofenceView[];
  save: FormAction;
  remove: FormAction;
  /** Prefills a new location (e.g. the branch's map pin). */
  suggestedCenter?: { lat: number; lng: number } | null;
}) {
  const [editing, setEditing] = React.useState<GeofenceView | "new" | null>(null);
  const active = fences.filter((f) => f.isActive).length;
  return (
    <section className="mt-6 border-t border-border pt-4" aria-labelledby="fences-h">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 id="fences-h" className="text-sm font-semibold">
          Punch locations <span className="font-normal text-fg-muted">({active})</span>
        </h3>
        {editing === null && (
          <Button type="button" variant="tertiary" size="sm" onClick={() => setEditing("new")}>
            <Plus /> Add location
          </Button>
        )}
      </div>
      <p className="mb-3 text-xs text-fg-muted">A phone punch inside any of these circles is approved straight away. Use one per gate or building if the site is large.</p>
      {editing === "new" && <FenceForm owner={owner} save={save} initial={suggestedCenter ? { name: ownerName, ...suggestedCenter } : { name: ownerName }} onDone={() => setEditing(null)} />}
      {fences.length === 0 && editing === null ? (
        <EmptyState compact icon={MapPin} title="No punch location yet. People here can't punch from the phone until you add one." />
      ) : (
        <ul className="divide-y divide-border">
          {fences.map((f) =>
            editing !== "new" && editing?.id === f.id ? (
              <li key={f.id} className="py-2">
                <FenceForm owner={owner} save={save} fence={f} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={f.id} className={`flex min-h-14 items-center gap-3 py-2 ${f.isActive ? "" : "opacity-60"}`}>
                <MapPin className="size-4 shrink-0 text-fg-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{f.name}</span>
                    {!f.isActive && <StatusPill tone="neutral">Off</StatusPill>}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    <span className="tnum">{f.radiusM} m</span> around{" "}
                    <a
                      className="tnum text-primary hover:underline"
                      href={`https://www.google.com/maps?q=${f.lat},${f.lng}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {f.lat.toFixed(5)}, {f.lng.toFixed(5)}
                    </a>
                    {f.assignedCount ? ` · assigned to ${f.assignedCount} ${f.assignedCount === 1 ? "person" : "people"}` : ""}
                  </div>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(f)} aria-label={`Edit ${f.name}`}>
                  <Pencil />
                </Button>
                {f.assignedCount === 0 && (
                  <ConfirmAction
                    label="Delete"
                    variant="ghost"
                    size="sm"
                    danger
                    title={`Delete ${f.name}?`}
                    description="It will be removed for good. If phone punches were made here, you'll be asked to turn it off instead."
                    confirmLabel="Delete"
                    run={() => remove({ id: f.id })}
                  />
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

function FenceForm({
  owner,
  save,
  fence,
  initial,
  onDone,
}: {
  owner: { branchId: string } | { projectId: string };
  save: FormAction;
  fence?: GeofenceView;
  initial?: { name: string; lat?: number; lng?: number };
  onDone: () => void;
}) {
  // Field names carry a "gf_" prefix so they never clash with the drawer's
  // own form fields (ids are derived from names); map both ways here.
  const mapped = React.useCallback<FormAction>(
    async (input) => {
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) body[k.startsWith("gf_") ? k.slice(3) : k] = v;
      const r = await save(body);
      if (!r.ok && r.fieldErrors) r.fieldErrors = Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [`gf_${k}`, v]));
      return r;
    },
    [save],
  );
  const { errors, pending, onSubmit } = useActionForm(mapped, { extra: fence ? { id: fence.id } : owner, onSuccess: onDone });
  const latRef = React.useRef<HTMLInputElement>(null);
  const lngRef = React.useRef<HTMLInputElement>(null);
  const [locating, setLocating] = React.useState(false);
  const locate = () => {
    if (!navigator.geolocation) return toast.error("This device can't share its location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (latRef.current) latRef.current.value = pos.coords.latitude.toFixed(6);
        if (lngRef.current) lngRef.current.value = pos.coords.longitude.toFixed(6);
        setLocating(false);
        toast.success(`Location filled in (accurate to about ${Math.round(pos.coords.accuracy)} m). Save to keep it.`);
      },
      () => {
        setLocating(false);
        toast.error("Couldn't get your location. Allow location access, or type the coordinates.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  return (
    <FormProvider value={{ errors, pending, readOnly: false }}>
      <form onSubmit={onSubmit} noValidate className="mb-3 rounded-[10px] border border-border bg-subtle/40 p-3">
        <FormSection title={fence ? `Edit ${fence.name}` : "Add punch location"}>
          <TextField name="gf_name" label="Name" required defaultValue={fence?.name ?? initial?.name ?? ""} maxLength={120} placeholder="Main gate" />
          <div className="grid grid-cols-2 gap-3">
            <TextField ref={latRef} name="gf_lat" label="Latitude" required defaultValue={fence?.lat ?? initial?.lat ?? ""} inputMode="decimal" placeholder="18.591300" />
            <TextField ref={lngRef} name="gf_lng" label="Longitude" required defaultValue={fence?.lng ?? initial?.lng ?? ""} inputMode="decimal" placeholder="73.738900" />
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <TextField name="gf_radiusM" label="Radius (metres)" required defaultValue={fence?.radiusM ?? 200} inputMode="numeric" hint="25 to 5,000 m. Offices about 150 to 200 m, sites 200 to 500 m." />
            <Button type="button" variant="secondary" onClick={locate} disabled={locating} className="mb-5">
              <LocateFixed /> {locating ? "Finding…" : "Use my location"}
            </Button>
          </div>
          <CheckField name="gf_isActive" label="Active" defaultChecked={fence?.isActive ?? true} hint="Turned-off locations stay on old punches but no longer count." />
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : fence ? "Save location" : "Add location"}
            </Button>
            <Button type="button" variant="ghost" onClick={onDone}>
              <X /> Cancel
            </Button>
          </div>
        </FormSection>
      </form>
    </FormProvider>
  );
}
