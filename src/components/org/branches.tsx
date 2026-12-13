"use client";

import * as React from "react";
import { LocateFixed, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { toast } from "@/components/ui/toaster";
import { INDIAN_STATES, STATE_BY_CODE, stateName } from "@/lib/constants/india";
import { deleteBranchAction, deleteBranchGeofenceAction, saveBranchAction, saveBranchGeofenceAction } from "@/app/(app)/organization/branches/actions";
import type { GeofenceView } from "@/lib/attendance/geofences";
import { OUTSIDE_LABEL, SOURCE_LABEL } from "@/lib/attendance/labels";
import { GeofencesPanel } from "./branches-geofences";
import { CheckField, ConfirmAction, EntityDrawer, FormSection, SelectField, TextField } from "./action-form";
import { ActivePill, FilterSelect, Headcount, ListToolbar, ResponsiveList, SearchBox, matches } from "./responsive-list";

type BranchType = "OFFICE" | "FACTORY" | "PROJECT_SITE" | "WAREHOUSE";
export type BranchView = {
  id: string;
  code: string;
  name: string;
  type: BranchType;
  legalEntityId: string;
  legalEntity: { id: string; name: string };
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  stateCode: string;
  pincode: string | null;
  /** Map pin only. Phone punches are checked against `geofences`. */
  latitude: number | null;
  longitude: number | null;
  attendanceSource: "BIOMETRIC" | "MOBILE" | "BOTH";
  geofenceOutside: "BLOCK" | "FLAG";
  selfieRequired: boolean;
  geofences: GeofenceView[];
  isActive: boolean;
  employeeCount: number;
  _count: { projects: number };
};

const TYPE_LABEL: Record<BranchType, string> = { OFFICE: "Office", FACTORY: "Factory", PROJECT_SITE: "Project site", WAREHOUSE: "Warehouse" };
const TYPE_TONE: Record<BranchType, "primary" | "accent" | "info" | "neutral"> = { OFFICE: "primary", FACTORY: "neutral", PROJECT_SITE: "accent", WAREHOUSE: "info" };
const SOURCE_SHORT_LABEL: Record<BranchView["attendanceSource"], string> = { BIOMETRIC: "Machine", MOBILE: "Phone", BOTH: "Machine + phone" };

export function Branches({ branches, legalEntities }: { branches: BranchView[]; legalEntities: { id: string; name: string; isActive: boolean; isDefault: boolean }[] }) {
  // Keep the id, not the row, so the drawer shows fresh data (e.g. punch
  // locations) after the page revalidates.
  const [editingId, setEditing] = React.useState<string | null>(null);
  const editing: BranchView | "new" | null = editingId === "new" ? "new" : (branches.find((b) => b.id === editingId) ?? null);
  const [q, setQ] = React.useState("");
  const [type, setType] = React.useState("");
  const [state, setState] = React.useState("");
  const [status, setStatus] = React.useState("active");

  const states = [...new Set(branches.map((b) => b.stateCode))].sort((a, b) => stateName(a).localeCompare(stateName(b)));
  const rows = branches.filter(
    (b) =>
      matches(q, b.name, b.code, b.city, b.pincode) &&
      (!type || b.type === type) &&
      (!state || b.stateCode === state) &&
      (status === "all" || (status === "active" ? b.isActive : !b.isActive)),
  );
  const filtered = q || type || state || status !== "all";

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEditing("new")} className="w-full sm:w-auto">
          <Plus /> Add branch or site
        </Button>
      </div>
      {branches.length > 0 && (
        <ListToolbar count={`${rows.length} of ${branches.length}`}>
          <SearchBox value={q} onChange={setQ} placeholder="Search name, code, city or PIN" label="Search branches" />
          <div className="grid grid-cols-3 gap-2 sm:flex">
            <FilterSelect label="Type" value={type} onChange={setType} options={[{ value: "", label: "All types" }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
            <FilterSelect label="State" value={state} onChange={setState} options={[{ value: "", label: "All states" }, ...states.map((s) => ({ value: s, label: stateName(s) }))]} />
            <FilterSelect
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
                { value: "all", label: "All" },
              ]}
            />
          </div>
        </ListToolbar>
      )}
      <ResponsiveList
        rows={rows}
        getKey={(b) => b.id}
        onRowClick={(b) => setEditing(b.id)}
        rowLabel={(b) => `Edit ${b.name}`}
        rowClassName={(b) => (b.isActive ? undefined : "opacity-60")}
        empty={
          branches.length === 0 ? (
            <EmptyState icon={MapPin} title="Add your first office or site. The branch state decides Professional Tax and holidays." action={<Button onClick={() => setEditing("new")}>Add branch</Button>} />
          ) : (
            <EmptyState
              icon={MapPin}
              title="No branches match these filters."
              action={
                filtered ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setQ("");
                      setType("");
                      setState("");
                      setStatus("all");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          )
        }
        columns={[
          {
            key: "name",
            header: "Branch",
            cell: (b) => (
              <div className="min-w-0">
                <div className="font-medium">{b.name}</div>
                <div className="text-xs text-fg-muted">{b.code}</div>
              </div>
            ),
          },
          { key: "type", header: "Type", cell: (b) => <StatusPill tone={TYPE_TONE[b.type]}>{TYPE_LABEL[b.type]}</StatusPill> },
          {
            key: "place",
            header: "Location",
            cell: (b) => (
              <div>
                <div>{[b.city, stateName(b.stateCode)].filter(Boolean).join(", ")}</div>
                <div className="text-xs text-fg-muted">
                  {b.pincode ?? ""}
                  {STATE_BY_CODE[b.stateCode]?.pt ? (b.pincode ? " · PT applies" : "PT applies") : ""}
                </div>
              </div>
            ),
          },
          { key: "entity", header: "Legal entity", cell: (b) => <span className="text-fg-muted">{b.legalEntity.name}</span> },
          { key: "attendance", header: "Attendance", cell: (b) => <AttendanceCell b={b} /> },
          { key: "people", header: "People", cell: (b) => <Headcount n={b.employeeCount} />, className: "whitespace-nowrap" },
          { key: "status", header: "Status", cell: (b) => <ActivePill active={b.isActive} /> },
        ]}
        mobile={(b) => ({
          title: b.name,
          subtitle: `${b.code} · ${[b.city, stateName(b.stateCode)].filter(Boolean).join(", ")}`,
          meta: (
            <>
              <StatusPill tone={TYPE_TONE[b.type]}>{TYPE_LABEL[b.type]}</StatusPill>
              {!b.isActive && <ActivePill active={false} />}
              <span className="text-xs text-fg-muted">
                <Headcount n={b.employeeCount} /> · {SOURCE_SHORT_LABEL[b.attendanceSource]}
              </span>
            </>
          ),
        })}
      />

      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add branch or site" : "Edit branch"}
        description={editing && editing !== "new" ? `${editing.name} · ${editing.code}` : "An office, factory, project site or warehouse where people work."}
        action={saveBranchAction}
        extra={editing && editing !== "new" ? { id: editing.id } : undefined}
        after={
          editing && editing !== "new" ? (
            <GeofencesPanel
              owner={{ branchId: editing.id }}
              ownerName={editing.name}
              fences={editing.geofences}
              save={saveBranchGeofenceAction}
              remove={deleteBranchGeofenceAction}
              suggestedCenter={editing.latitude !== null && editing.longitude !== null ? { lat: editing.latitude, lng: editing.longitude } : null}
            />
          ) : undefined
        }
        secondary={
          editing && editing !== "new" && editing.employeeCount === 0 && editing._count.projects === 0 ? (
            <ConfirmAction
              label="Delete"
              danger
              title={`Delete ${editing.name}?`}
              description="No one works here and no project uses it, so it will be removed for good. To keep it for history, untick Active instead."
              confirmLabel="Delete branch"
              run={() => deleteBranchAction({ id: editing.id })}
              onDone={() => setEditing(null)}
            />
          ) : undefined
        }
      >
        {editing && <BranchFields key={editing === "new" ? "new" : editing.id} branch={editing === "new" ? null : editing} legalEntities={legalEntities} />}
      </EntityDrawer>
    </>
  );
}

function AttendanceCell({ b }: { b: BranchView }) {
  const fences = b.geofences.filter((f) => f.isActive).length;
  const phone = b.attendanceSource !== "BIOMETRIC";
  return (
    <div>
      <div>{SOURCE_SHORT_LABEL[b.attendanceSource]}</div>
      <div className={`text-xs ${phone && fences === 0 ? "text-warning" : "text-fg-muted"}`}>
        {fences ? `${fences} punch location${fences === 1 ? "" : "s"}` : phone ? "No punch location yet" : "No punch location"}
      </div>
    </div>
  );
}

function BranchFields({ branch: b, legalEntities }: { branch: BranchView | null; legalEntities: { id: string; name: string; isActive: boolean; isDefault: boolean }[] }) {
  const latRef = React.useRef<HTMLInputElement>(null);
  const lngRef = React.useRef<HTMLInputElement>(null);
  const [locating, setLocating] = React.useState(false);
  const defaultEntity = legalEntities.find((l) => l.isDefault && l.isActive)?.id ?? legalEntities.find((l) => l.isActive)?.id ?? "";

  const locate = () => {
    if (!navigator.geolocation) return toast.error("This device can't share its location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (latRef.current) latRef.current.value = pos.coords.latitude.toFixed(6);
        if (lngRef.current) lngRef.current.value = pos.coords.longitude.toFixed(6);
        setLocating(false);
        toast.success("Location filled in. Save to keep it.");
      },
      () => {
        setLocating(false);
        toast.error("Couldn't get your location. Allow location access, or type the coordinates.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <>
      <FormSection title="Details">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
          <TextField name="code" label="Code" required defaultValue={b?.code ?? ""} maxLength={20} autoCapitalize="characters" placeholder="PUN-HO" />
          <TextField name="name" label="Name" required defaultValue={b?.name ?? ""} maxLength={120} placeholder="Pune Head Office" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField name="type" label="Type" required defaultValue={b?.type ?? "OFFICE"} options={Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))} />
          <SelectField
            name="legalEntityId"
            label="Legal entity"
            required
            defaultValue={b?.legalEntityId ?? defaultEntity}
            placeholder="Pick a legal entity"
            options={legalEntities.filter((l) => l.isActive || l.id === b?.legalEntityId).map((l) => ({ value: l.id, label: l.isActive ? l.name : `${l.name} (inactive)` }))}
          />
        </div>
        {b && <CheckField name="isActive" label="Active" defaultChecked={b.isActive} hint="Inactive branches disappear from pickers but stay on past records." />}
      </FormSection>
      <FormSection title="Address">
        <TextField name="addressLine1" label="Address line 1" defaultValue={b?.addressLine1 ?? ""} maxLength={200} />
        <TextField name="addressLine2" label="Address line 2" defaultValue={b?.addressLine2 ?? ""} maxLength={200} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField name="city" label="City" defaultValue={b?.city ?? ""} maxLength={80} />
          <TextField name="pincode" label="PIN code" defaultValue={b?.pincode ?? ""} maxLength={6} inputMode="numeric" />
        </div>
        <SelectField
          name="stateCode"
          label="State"
          required
          placeholder="Pick a state"
          defaultValue={b?.stateCode ?? ""}
          options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name}${s.pt ? "" : " (no PT)"}` }))}
          hint={
            b && b.employeeCount > 0
              ? `Decides Professional Tax, LWF and holidays. Changing it affects the ${b.employeeCount} people posted here from the next payroll.`
              : "Decides Professional Tax, LWF and the holiday list for people posted here."
          }
        />
      </FormSection>
      <FormSection title="Attendance" description="How people posted here mark attendance. HR can change it for one person from their profile.">
        <SelectField
          name="attendanceSource"
          label="How people here mark attendance"
          required
          defaultValue={b?.attendanceSource ?? "BIOMETRIC"}
          options={Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }))}
        />
        <SelectField
          name="geofenceOutside"
          label="Phone punch outside the punch locations"
          required
          defaultValue={b?.geofenceOutside ?? "BLOCK"}
          options={Object.entries(OUTSIDE_LABEL).map(([value, label]) => ({ value, label }))}
          hint="Approval goes to the manager and HR. People with their own assigned punch locations always go for approval when outside them."
        />
        <CheckField name="selfieRequired" label="Selfie required with phone punch" defaultChecked={b?.selfieRequired ?? true} />
        {!b && <p className="text-xs text-fg-muted">Save the branch first, then add its punch locations.</p>}
      </FormSection>
      <FormSection title="Map pin" description="Optional. Shows the branch on maps and pre-fills new punch locations. Punches are checked against the punch locations below, not this pin.">
        <div className="grid grid-cols-2 gap-4">
          <TextField ref={latRef} name="latitude" label="Latitude" defaultValue={b?.latitude ?? ""} inputMode="decimal" placeholder="18.559600" />
          <TextField ref={lngRef} name="longitude" label="Longitude" defaultValue={b?.longitude ?? ""} inputMode="decimal" placeholder="73.779900" />
        </div>
        <Button type="button" variant="secondary" onClick={locate} disabled={locating} className="w-full sm:w-auto">
          <LocateFixed /> {locating ? "Finding…" : "Use my location"}
        </Button>
      </FormSection>
    </>
  );
}
