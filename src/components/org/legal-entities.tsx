"use client";

import * as React from "react";
import { Building2, Pencil, Plus, TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { DetailItem, EmptyState } from "@/components/ui/misc";
import { INDIAN_STATES, STATE_BY_CODE, stateName } from "@/lib/constants/india";
import { formatDate, toDateInput } from "@/lib/utils";
import {
  deleteLegalEntityAction,
  deleteStateRegistrationAction,
  saveLegalEntityAction,
  saveStateRegistrationAction,
  setLegalEntityActiveAction,
} from "@/app/(app)/organization/actions";
import { CheckField, ConfirmAction, EntityDrawer, FormSection, SelectField, TextField } from "./action-form";

type RegType = "PT" | "LWF" | "SE";
type Registration = { id: string; stateCode: string; type: RegType; number: string; validUntil: Date | null };
export type LegalEntityView = {
  id: string;
  name: string;
  tradeName: string | null;
  pan: string | null;
  tan: string | null;
  gstin: string | null;
  cin: string | null;
  pfEstablishmentCode: string | null;
  esicCode: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  isDefault: boolean;
  isActive: boolean;
  stateRegistrations: Registration[];
  branchStates: string[];
  employeeCount: number;
  _count: { branches: number; costCentres: number };
};

const REG_LABEL: Record<RegType, string> = { PT: "Professional Tax", LWF: "Labour Welfare Fund", SE: "Shops & Establishments" };
const STATE_OPTIONS = INDIAN_STATES.map((s) => ({ value: s.code, label: s.name }));

export function LegalEntities({ entities, canManage, canStatutory }: { entities: LegalEntityView[]; canManage: boolean; canStatutory: boolean }) {
  const [editing, setEditing] = React.useState<LegalEntityView | "new" | null>(null);
  const [reg, setReg] = React.useState<{ entity: LegalEntityView; reg?: Registration; stateCode?: string; type?: RegType } | null>(null);

  return (
    <section id="legal-entities" className="scroll-mt-20">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold">Legal entities</h2>
          <p className="text-sm text-fg-muted">Each company in your group, with its own PAN, TAN, PF and ESIC codes. Payroll runs per legal entity.</p>
        </div>
        {canManage && (
          <Button variant="secondary" onClick={() => setEditing("new")} className="shrink-0">
            <Plus /> <span className="hidden sm:inline">Add legal entity</span>
            <span className="sm:hidden">Add</span>
          </Button>
        )}
      </div>

      {entities.length === 0 ? (
        <Card>
          <EmptyState
            icon={Building2}
            title="Add your company's legal entity to start. Payroll and statutory filings need it."
            action={canManage ? <Button onClick={() => setEditing("new")}>Add legal entity</Button> : undefined}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {entities.map((e) => (
            <EntityCard
              key={e.id}
              entity={e}
              canEdit={canManage || canStatutory}
              canStatutory={canStatutory}
              onEdit={() => setEditing(e)}
              onReg={(r) => setReg({ entity: e, ...r })}
            />
          ))}
        </div>
      )}

      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add legal entity" : "Edit legal entity"}
        description={editing && editing !== "new" ? editing.name : "A company or LLP in your group."}
        action={saveLegalEntityAction}
        extra={editing && editing !== "new" ? { id: editing.id } : undefined}
        secondary={editing && editing !== "new" && canManage ? <EntityDangerActions entity={editing} onDone={() => setEditing(null)} /> : undefined}
      >
        {editing && <EntityFields entity={editing === "new" ? null : editing} canManage={canManage} canStatutory={canStatutory} />}
      </EntityDrawer>

      <EntityDrawer
        open={reg !== null}
        onOpenChange={(o) => !o && setReg(null)}
        title={reg?.reg ? "Edit registration" : "Add state registration"}
        description={reg?.entity.name}
        action={saveStateRegistrationAction}
        extra={reg ? { legalEntityId: reg.entity.id, ...(reg.reg ? { stateCode: reg.reg.stateCode, type: reg.reg.type } : {}) } : undefined}
        secondary={
          reg?.reg ? (
            <ConfirmAction
              label="Remove"
              danger
              title="Remove this registration?"
              description={`${REG_LABEL[reg.reg.type]} registration ${reg.reg.number} for ${stateName(reg.reg.stateCode)} will be removed from ${reg.entity.name}.`}
              confirmLabel="Remove"
              run={() => deleteStateRegistrationAction({ id: reg.reg!.id })}
              onDone={() => setReg(null)}
            />
          ) : undefined
        }
      >
        {reg && (
          <>
            <SelectField
              name="stateCode"
              label="State"
              required
              options={STATE_OPTIONS}
              placeholder="Pick a state"
              defaultValue={reg.reg?.stateCode ?? reg.stateCode ?? reg.entity.stateCode ?? ""}
              disabled={!!reg.reg}
            />
            <SelectField
              name="type"
              label="Registration"
              required
              options={(["PT", "LWF", "SE"] as RegType[]).map((t) => ({ value: t, label: REG_LABEL[t] }))}
              defaultValue={reg.reg?.type ?? reg.type ?? "PT"}
              disabled={!!reg.reg}
              hint="Professional Tax applies only in states that levy it."
            />
            <TextField name="number" label="Registration number" required defaultValue={reg.reg?.number ?? ""} maxLength={60} autoComplete="off" />
            <TextField name="validUntil" label="Valid until" type="date" defaultValue={toDateInput(reg.reg?.validUntil ? new Date(reg.reg.validUntil) : null)} hint="Leave empty if it doesn't expire." />
          </>
        )}
      </EntityDrawer>
    </section>
  );
}

function EntityCard({
  entity: e,
  canEdit,
  canStatutory,
  onEdit,
  onReg,
}: {
  entity: LegalEntityView;
  canEdit: boolean;
  canStatutory: boolean;
  onEdit: () => void;
  onReg: (r: { reg?: Registration; stateCode?: string; type?: RegType }) => void;
}) {
  const haveReg = new Set(e.stateRegistrations.map((r) => `${r.stateCode}:${r.type}`));
  const missingPt = e.isActive ? e.branchStates.filter((s) => STATE_BY_CODE[s]?.pt && !haveReg.has(`${s}:PT`)) : [];
  const address = [e.addressLine1, e.addressLine2, e.city, e.stateCode ? stateName(e.stateCode) : null, e.pincode].filter(Boolean).join(", ");
  const val = (v: string | null, empty = "Not added") => (v ? <span className="font-mono text-[13px]">{v}</span> : <span className="text-fg-muted">{empty}</span>);

  return (
    <Card className={e.isActive ? undefined : "opacity-75"}>
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{e.name}</h3>
            {e.isDefault && <StatusPill tone="primary">Default</StatusPill>}
            {!e.isActive && <StatusPill>Inactive</StatusPill>}
          </div>
          <p className="text-xs text-fg-muted">
            {e.tradeName ? `${e.tradeName} · ` : ""}
            {e._count.branches} branch{e._count.branches === 1 ? "" : "es"} · {e.employeeCount} active employee{e.employeeCount === 1 ? "" : "s"}
          </p>
        </div>
        {canEdit && (
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`Edit ${e.name}`}>
            <Pencil /> Edit
          </Button>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <DetailItem label="PAN" value={val(e.pan)} />
        <DetailItem label="TAN" value={val(e.tan)} />
        <DetailItem label="GSTIN" value={val(e.gstin)} />
        <DetailItem label="CIN / LLPIN" value={val(e.cin)} />
        <DetailItem label="PF code" value={val(e.pfEstablishmentCode, "Not registered yet")} />
        <DetailItem label="ESIC code" value={val(e.esicCode, "Not registered yet")} />
        <DetailItem className="col-span-2 sm:col-span-3 lg:col-span-6" label="Registered address" value={address || <span className="text-fg-muted">Not added</span>} />
      </dl>
      <div className="border-t border-border px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-medium">State registrations</h4>
          {canStatutory && (
            <Button variant="tertiary" size="sm" onClick={() => onReg({})}>
              <Plus /> Add
            </Button>
          )}
        </div>
        {missingPt.map((s) => (
          <div key={s} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-warning-soft px-3 py-2 text-sm text-warning">
            <span className="flex items-center gap-2">
              <TriangleAlert className="size-4 shrink-0" aria-hidden />
              Professional Tax registration missing for {stateName(s)}, where you have a branch.
            </span>
            {canStatutory && (
              <Button variant="secondary" size="sm" onClick={() => onReg({ stateCode: s, type: "PT" })}>
                Add PT number
              </Button>
            )}
          </div>
        ))}
        {e.stateRegistrations.length === 0 ? (
          missingPt.length === 0 && <p className="text-sm text-fg-muted">No PT, LWF or Shops & Establishments numbers added.</p>
        ) : (
          <ul className="divide-y divide-border">
            {e.stateRegistrations.map((r) => {
              const expired = r.validUntil && new Date(r.validUntil) < new Date();
              return (
                <li key={r.id} className="flex min-h-11 items-center gap-3 py-1.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{stateName(r.stateCode)}</span>
                    <span className="text-fg-muted"> · {REG_LABEL[r.type]}</span>
                    <div className="truncate font-mono text-[13px]">{r.number}</div>
                  </div>
                  {r.validUntil && (
                    <StatusPill tone={expired ? "danger" : "neutral"}>{expired ? "Expired" : "Valid till"} {formatDate(r.validUntil)}</StatusPill>
                  )}
                  {canStatutory && (
                    <Button variant="ghost" size="icon" onClick={() => onReg({ reg: r })} aria-label={`Edit ${REG_LABEL[r.type]} registration for ${stateName(r.stateCode)}`}>
                      <Pencil />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

function EntityFields({ entity: e, canManage, canStatutory }: { entity: LegalEntityView | null; canManage: boolean; canStatutory: boolean }) {
  const panRef = React.useRef<HTMLInputElement>(null);
  const general = !canManage;
  const statutory = !canStatutory;
  return (
    <>
      <FormSection title="Company">
        <TextField name="name" label="Legal name" required defaultValue={e?.name ?? ""} disabled={general} maxLength={160} hint="As on the PAN card and certificate of incorporation." />
        <TextField name="tradeName" label="Trade name" defaultValue={e?.tradeName ?? ""} disabled={general} maxLength={120} />
        {e?.isDefault && <input type="hidden" name="isDefault" value="true" />}
        {!e?.isDefault && <CheckField name="isDefault" label="Make this the default entity" defaultChecked={false} disabled={general} hint="New employees and branches pick the default entity first." />}
      </FormSection>
      <FormSection title="Statutory IDs" description={canStatutory ? "Checked for format only. PF and ESIC can stay empty until you're registered." : "Only HR Admin or Payroll Admin can change these."}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            name="gstin"
            label="GSTIN"
            defaultValue={e?.gstin ?? ""}
            disabled={statutory}
            maxLength={15}
            autoCapitalize="characters"
            autoComplete="off"
            hint="Fills the PAN for you."
            onBlur={(ev) => {
              const g = ev.currentTarget.value.trim().toUpperCase();
              if (g.length === 15 && panRef.current && !panRef.current.value) panRef.current.value = g.slice(2, 12);
            }}
          />
          <TextField ref={panRef} name="pan" label="PAN" defaultValue={e?.pan ?? ""} disabled={statutory} maxLength={10} autoCapitalize="characters" autoComplete="off" placeholder="AAAAA9999A" />
          <TextField name="tan" label="TAN" defaultValue={e?.tan ?? ""} disabled={statutory} maxLength={10} autoCapitalize="characters" autoComplete="off" placeholder="AAAA99999A" />
          <TextField name="cin" label="CIN or LLPIN" defaultValue={e?.cin ?? ""} disabled={statutory} maxLength={21} autoCapitalize="characters" autoComplete="off" />
          <TextField name="pfEstablishmentCode" label="PF establishment code" defaultValue={e?.pfEstablishmentCode ?? ""} disabled={statutory} maxLength={15} autoCapitalize="characters" autoComplete="off" placeholder="MHPUN1234567000" />
          <TextField name="esicCode" label="ESIC employer code" defaultValue={e?.esicCode ?? ""} disabled={statutory} maxLength={17} inputMode="numeric" autoComplete="off" placeholder="17 digits" />
        </div>
      </FormSection>
      <FormSection title="Registered address">
        <TextField name="addressLine1" label="Address line 1" defaultValue={e?.addressLine1 ?? ""} disabled={general} maxLength={200} />
        <TextField name="addressLine2" label="Address line 2" defaultValue={e?.addressLine2 ?? ""} disabled={general} maxLength={200} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField name="city" label="City" defaultValue={e?.city ?? ""} disabled={general} maxLength={80} />
          <TextField name="pincode" label="PIN code" defaultValue={e?.pincode ?? ""} disabled={general} maxLength={6} inputMode="numeric" />
        </div>
        <SelectField name="stateCode" label="State" options={STATE_OPTIONS} placeholder="Pick a state" defaultValue={e?.stateCode ?? ""} disabled={general} />
      </FormSection>
    </>
  );
}

function EntityDangerActions({ entity: e, onDone }: { entity: LegalEntityView; onDone: () => void }) {
  if (e.isDefault) return null;
  const unused = e._count.branches === 0 && e._count.costCentres === 0 && e.employeeCount === 0;
  return (
    <>
      {e.isActive ? (
        <ConfirmAction
          label="Deactivate"
          title={`Deactivate ${e.name}?`}
          description="It disappears from pickers. Past payroll and records keep it. You can reactivate it any time."
          confirmLabel="Deactivate"
          run={() => setLegalEntityActiveAction({ id: e.id, active: false })}
          onDone={onDone}
        />
      ) : (
        <ConfirmAction
          label="Reactivate"
          title={`Reactivate ${e.name}?`}
          description="It shows up in pickers again."
          confirmLabel="Reactivate"
          run={() => setLegalEntityActiveAction({ id: e.id, active: true })}
          onDone={onDone}
        />
      )}
      {unused && (
        <ConfirmAction
          label="Delete"
          danger
          title={`Delete ${e.name}?`}
          description="Nothing uses this entity yet, so it will be removed for good, with its state registrations."
          confirmLabel="Delete"
          run={() => deleteLegalEntityAction({ id: e.id })}
          onDone={onDone}
        />
      )}
    </>
  );
}
