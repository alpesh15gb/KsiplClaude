"use client";

import * as React from "react";
import { BriefcaseBusiness, DoorOpen, Landmark, Plus, Rows3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { formatINR } from "@/lib/utils";
import {
  deleteCostCentreAction,
  deleteEmploymentTypeAction,
  deleteExitReasonAction,
  deleteGradeAction,
  saveCostCentreAction,
  saveEmploymentTypeAction,
  saveExitReasonAction,
  saveGradeAction,
  setCostCentreActiveAction,
  setEmploymentTypeActiveAction,
  setExitReasonActiveAction,
  setGradeActiveAction,
} from "@/app/(app)/master-data/actions";
import { CheckField, EntityDrawer, FormSection, LifecycleActions, SelectField, TextField } from "./action-form";
import { ActivePill, FilterSelect, Headcount, ListToolbar, ResponsiveList, SearchBox, matches } from "./responsive-list";

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All" },
];
const statusOk = (status: string, active: boolean) => status === "all" || (status === "active" ? active : !active);

/** Shared header row: optional search + status filter + add button. */
function MasterBar({
  q,
  setQ,
  status,
  setStatus,
  searchLabel,
  addLabel,
  onAdd,
  count,
}: {
  q: string;
  setQ: (v: string) => void;
  status: string;
  setStatus: (v: string) => void;
  searchLabel: string;
  addLabel: string;
  onAdd: () => void;
  count: string;
}) {
  return (
    <ListToolbar count={count}>
      <SearchBox value={q} onChange={setQ} placeholder={searchLabel} label={searchLabel} />
      <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} />
      <Button onClick={onAdd} className="sm:order-last">
        <Plus /> {addLabel}
      </Button>
    </ListToolbar>
  );
}

function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      title="No records for these filters."
      action={
        <Button variant="secondary" onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

// ─── Grades ────────────────────────────────────────────────────────────────

export type GradeView = { id: string; name: string; rank: number; ctcMinRupees: number | null; ctcMaxRupees: number | null; isActive: boolean; headcount: number; _count: { designations: number } };

function band(g: GradeView) {
  if (g.ctcMinRupees === null && g.ctcMaxRupees === null) return null;
  if (g.ctcMinRupees !== null && g.ctcMaxRupees !== null) return `${formatINR(g.ctcMinRupees)} – ${formatINR(g.ctcMaxRupees)}`;
  return g.ctcMinRupees !== null ? `From ${formatINR(g.ctcMinRupees)}` : `Up to ${formatINR(g.ctcMaxRupees!)}`;
}

export function GradesMaster({ grades }: { grades: GradeView[] }) {
  const [editing, setEditing] = React.useState<GradeView | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = grades.filter((g) => matches(q, g.name) && statusOk(status, g.isActive));
  const cur = editing && editing !== "new" ? editing : null;
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Rank 1 is the most senior. The CTC band is a soft check: payroll warns when a salary falls outside it.</p>
      <MasterBar q={q} setQ={setQ} status={status} setStatus={setStatus} searchLabel="Search grades" addLabel="Add grade" onAdd={() => setEditing("new")} count={`${rows.length} of ${grades.length}`} />
      <ResponsiveList
        rows={rows}
        getKey={(g) => g.id}
        onRowClick={setEditing}
        rowLabel={(g) => `Edit grade ${g.name}`}
        rowClassName={(g) => (g.isActive ? undefined : "opacity-60")}
        empty={grades.length ? <NoMatch onClear={() => (setQ(""), setStatus("all"))} /> : <EmptyState icon={Rows3} title="Add grades or bands, like M1 or S2, to group salary levels." action={<Button onClick={() => setEditing("new")}>Add grade</Button>} />}
        columns={[
          { key: "rank", header: "Rank", cell: (g) => <span className="tnum">{g.rank}</span>, className: "w-16" },
          { key: "name", header: "Grade", cell: (g) => <span className="font-medium">{g.name}</span> },
          { key: "band", header: "CTC band (per year)", cell: (g) => <span className="tnum">{band(g) ?? <span className="text-fg-muted">—</span>}</span> },
          { key: "desig", header: "Designations", cell: (g) => <span className="tnum">{g._count.designations || "—"}</span> },
          { key: "people", header: "People", cell: (g) => <Headcount n={g.headcount} /> },
          { key: "status", header: "Status", cell: (g) => <ActivePill active={g.isActive} /> },
        ]}
        mobile={(g) => ({
          title: `${g.name}`,
          subtitle: [`Rank ${g.rank}`, band(g)].filter(Boolean).join(" · "),
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={g.headcount} />
              </span>
              {!g.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? `Edit grade ${cur.name}` : "Add grade"}
        action={saveGradeAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <LifecycleActions
              name={`grade ${cur.name}`}
              active={cur.isActive}
              inUse={cur.headcount > 0 || cur._count.designations > 0}
              setActive={(active) => setGradeActiveAction({ id: cur.id, active })}
              remove={() => deleteGradeAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <TextField name="name" label="Grade" required defaultValue={cur?.name ?? ""} maxLength={40} placeholder="M1" />
              <TextField name="rank" label="Rank" required type="number" inputMode="numeric" min={1} max={99} defaultValue={cur?.rank ?? (grades.length ? Math.max(...grades.map((g) => g.rank)) + 1 : 1)} />
            </div>
            <FormSection title="CTC band (optional)" description="Annual CTC in rupees.">
              <div className="grid grid-cols-2 gap-4">
                <TextField name="ctcMinRupees" label="Minimum ₹" inputMode="numeric" defaultValue={cur?.ctcMinRupees ?? ""} placeholder="3,00,000" />
                <TextField name="ctcMaxRupees" label="Maximum ₹" inputMode="numeric" defaultValue={cur?.ctcMaxRupees ?? ""} placeholder="6,00,000" />
              </div>
            </FormSection>
          </>
        )}
      </EntityDrawer>
    </>
  );
}

// ─── Cost centres ──────────────────────────────────────────────────────────

export type CostCentreView = {
  id: string;
  code: string;
  name: string;
  legalEntityId: string;
  legalEntity: { id: string; name: string };
  isActive: boolean;
  headcount: number;
  _count: { departments: number; projects: number };
};

export function CostCentresMaster({ costCentres, legalEntities }: { costCentres: CostCentreView[]; legalEntities: { id: string; name: string; isActive: boolean; isDefault: boolean }[] }) {
  const [editing, setEditing] = React.useState<CostCentreView | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = costCentres.filter((c) => matches(q, c.name, c.code) && statusOk(status, c.isActive));
  const cur = editing && editing !== "new" ? editing : null;
  const defaultEntity = legalEntities.find((l) => l.isDefault)?.id ?? "";
  const multiEntity = legalEntities.length > 1;
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Used in the salary register and accounting exports. Departments pass their cost centre to new joiners.</p>
      <MasterBar q={q} setQ={setQ} status={status} setStatus={setStatus} searchLabel="Search cost centres" addLabel="Add cost centre" onAdd={() => setEditing("new")} count={`${rows.length} of ${costCentres.length}`} />
      <ResponsiveList
        rows={rows}
        getKey={(c) => c.id}
        onRowClick={setEditing}
        rowLabel={(c) => `Edit ${c.name}`}
        rowClassName={(c) => (c.isActive ? undefined : "opacity-60")}
        empty={costCentres.length ? <NoMatch onClear={() => (setQ(""), setStatus("all"))} /> : <EmptyState icon={Landmark} title="Add cost centres to split salary costs in your accounts." action={<Button onClick={() => setEditing("new")}>Add cost centre</Button>} />}
        columns={[
          {
            key: "name",
            header: "Cost centre",
            cell: (c) => (
              <div>
                <div className="font-medium">{c.name}</div>
                <div className="text-xs text-fg-muted">{c.code}</div>
              </div>
            ),
          },
          { key: "entity", header: "Legal entity", cell: (c) => <span className="text-fg-muted">{c.legalEntity.name}</span> },
          { key: "used", header: "Used by", cell: (c) => <span className="text-fg-muted">{usedBy(c)}</span> },
          { key: "people", header: "People", cell: (c) => <Headcount n={c.headcount} /> },
          { key: "status", header: "Status", cell: (c) => <ActivePill active={c.isActive} /> },
        ]}
        mobile={(c) => ({
          title: c.name,
          subtitle: `${c.code}${multiEntity ? ` · ${c.legalEntity.name}` : ""}`,
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={c.headcount} />
              </span>
              {!c.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? "Edit cost centre" : "Add cost centre"}
        description={cur ? `${cur.name} · ${cur.code}` : undefined}
        action={saveCostCentreAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <LifecycleActions
              name={cur.name}
              active={cur.isActive}
              inUse={cur.headcount > 0 || cur._count.departments > 0 || cur._count.projects > 0}
              setActive={(active) => setCostCentreActiveAction({ id: cur.id, active })}
              remove={() => deleteCostCentreAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
              <TextField name="code" label="Code" required defaultValue={cur?.code ?? ""} maxLength={20} autoCapitalize="characters" placeholder="CC-HO" />
              <TextField name="name" label="Name" required defaultValue={cur?.name ?? ""} maxLength={120} placeholder="Head office overheads" />
            </div>
            <SelectField
              name="legalEntityId"
              label="Legal entity"
              required
              defaultValue={cur?.legalEntityId ?? defaultEntity}
              placeholder="Pick a legal entity"
              options={legalEntities.filter((l) => l.isActive || l.id === cur?.legalEntityId).map((l) => ({ value: l.id, label: l.name }))}
            />
          </>
        )}
      </EntityDrawer>
    </>
  );
}

function usedBy(c: CostCentreView) {
  const bits = [c._count.departments && `${c._count.departments} dept${c._count.departments === 1 ? "" : "s"}`, c._count.projects && `${c._count.projects} project${c._count.projects === 1 ? "" : "s"}`].filter(Boolean);
  return bits.length ? bits.join(", ") : "—";
}

// ─── Employment types ──────────────────────────────────────────────────────

type Gratuity = "STANDARD" | "FIXED_TERM_PRO_RATA" | "NONE";
export type EmploymentTypeView = {
  id: string;
  code: string;
  name: string;
  defaultProbationMonths: number;
  noticeDays: number;
  probationNoticeDays: number;
  endDateRequired: boolean;
  gratuityRule: Gratuity;
  pfDefault: boolean;
  esiDefault: boolean;
  isActive: boolean;
  headcount: number;
};

const GRATUITY: Record<Gratuity, string> = { STANDARD: "Standard (after 5 years)", FIXED_TERM_PRO_RATA: "Pro rata after 1 year", NONE: "Not eligible" };

export function EmploymentTypesMaster({ types }: { types: EmploymentTypeView[] }) {
  const [editing, setEditing] = React.useState<EmploymentTypeView | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = types.filter((t) => matches(q, t.name, t.code) && statusOk(status, t.isActive));
  const cur = editing && editing !== "new" ? editing : null;
  const flags = (t: EmploymentTypeView) => (
    <div className="flex flex-wrap gap-1">
      <StatusPill tone={t.pfDefault ? "primary" : "neutral"}>{t.pfDefault ? "PF on" : "PF off"}</StatusPill>
      <StatusPill tone={t.esiDefault ? "primary" : "neutral"}>{t.esiDefault ? "ESI on" : "ESI off"}</StatusPill>
      {t.endDateRequired && <StatusPill tone="warning">End date needed</StatusPill>}
    </div>
  );
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Defaults filled in when you add someone. You can still change probation, notice and PF/ESI per person.</p>
      <MasterBar q={q} setQ={setQ} status={status} setStatus={setStatus} searchLabel="Search employment types" addLabel="Add type" onAdd={() => setEditing("new")} count={`${rows.length} of ${types.length}`} />
      <ResponsiveList
        rows={rows}
        getKey={(t) => t.id}
        onRowClick={setEditing}
        rowLabel={(t) => `Edit ${t.name}`}
        rowClassName={(t) => (t.isActive ? undefined : "opacity-60")}
        empty={types.length ? <NoMatch onClear={() => (setQ(""), setStatus("all"))} /> : <EmptyState icon={BriefcaseBusiness} title="Add employment types like Permanent, Contract or Intern." action={<Button onClick={() => setEditing("new")}>Add type</Button>} />}
        columns={[
          {
            key: "name",
            header: "Type",
            cell: (t) => (
              <div>
                <div className="font-medium">{t.name}</div>
                <div className="text-xs text-fg-muted">{t.code}</div>
              </div>
            ),
          },
          { key: "prob", header: "Probation", cell: (t) => (t.defaultProbationMonths ? `${t.defaultProbationMonths} months` : <span className="text-fg-muted">None</span>) },
          { key: "notice", header: "Notice", cell: (t) => <span className="tnum">{t.noticeDays} days{t.defaultProbationMonths ? <span className="text-fg-muted"> ({t.probationNoticeDays} in probation)</span> : null}</span> },
          { key: "flags", header: "Defaults", cell: flags },
          { key: "grat", header: "Gratuity", cell: (t) => <span className="text-fg-muted">{GRATUITY[t.gratuityRule]}</span> },
          { key: "people", header: "People", cell: (t) => <Headcount n={t.headcount} />, className: "whitespace-nowrap" },
          { key: "status", header: "Status", cell: (t) => <ActivePill active={t.isActive} /> },
        ]}
        mobile={(t) => ({
          title: t.name,
          subtitle: `${t.code} · ${t.defaultProbationMonths ? `${t.defaultProbationMonths}m probation · ` : ""}${t.noticeDays} days notice`,
          meta: (
            <>
              {flags(t)}
              {!t.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? "Edit employment type" : "Add employment type"}
        description={cur ? cur.name : undefined}
        action={saveEmploymentTypeAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <LifecycleActions
              name={cur.name}
              active={cur.isActive}
              inUse={cur.headcount > 0}
              usedNote="People are on this type, so it can't be deleted."
              setActive={(active) => setEmploymentTypeActiveAction({ id: cur.id, active })}
              remove={() => deleteEmploymentTypeAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
              <TextField name="code" label="Code" required defaultValue={cur?.code ?? ""} maxLength={20} autoCapitalize="characters" placeholder="PERM" />
              <TextField name="name" label="Name" required defaultValue={cur?.name ?? ""} maxLength={60} placeholder="Permanent" />
            </div>
            <FormSection title="Probation and notice">
              <div className="grid grid-cols-3 gap-3">
                <TextField name="defaultProbationMonths" label="Probation (months)" required type="number" inputMode="numeric" min={0} max={24} defaultValue={cur?.defaultProbationMonths ?? 6} />
                <TextField name="noticeDays" label="Notice (days)" required type="number" inputMode="numeric" min={0} max={180} defaultValue={cur?.noticeDays ?? 30} />
                <TextField name="probationNoticeDays" label="Notice in probation" required type="number" inputMode="numeric" min={0} max={180} defaultValue={cur?.probationNoticeDays ?? 15} />
              </div>
              <CheckField name="endDateRequired" label="End date required" defaultChecked={cur?.endDateRequired ?? false} hint="For fixed-term and contract hires." />
            </FormSection>
            <FormSection title="Statutory defaults">
              <CheckField name="pfDefault" label="PF applies by default" defaultChecked={cur?.pfDefault ?? true} />
              <CheckField name="esiDefault" label="ESI applies by default" defaultChecked={cur?.esiDefault ?? true} hint="ESI still applies only when gross pay is within the ESI wage ceiling." />
              <SelectField name="gratuityRule" label="Gratuity" required defaultValue={cur?.gratuityRule ?? "STANDARD"} options={Object.entries(GRATUITY).map(([value, label]) => ({ value, label }))} />
            </FormSection>
          </>
        )}
      </EntityDrawer>
    </>
  );
}

// ─── Exit reasons ──────────────────────────────────────────────────────────

type ExitCat = "VOLUNTARY" | "INVOLUNTARY" | "OTHER";
export type ExitReasonView = { id: string; name: string; category: ExitCat; regrettable: boolean; isActive: boolean };
const CAT: Record<ExitCat, { label: string; tone: "info" | "danger" | "neutral" }> = {
  VOLUNTARY: { label: "Voluntary", tone: "info" },
  INVOLUNTARY: { label: "Involuntary", tone: "danger" },
  OTHER: { label: "Other", tone: "neutral" },
};

export function ExitReasonsMaster({ reasons }: { reasons: ExitReasonView[] }) {
  const [editing, setEditing] = React.useState<ExitReasonView | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = reasons.filter((r) => matches(q, r.name) && statusOk(status, r.isActive));
  const cur = editing && editing !== "new" ? editing : null;
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Picked when someone leaves. Regrettable exits are counted separately in attrition reports.</p>
      <MasterBar q={q} setQ={setQ} status={status} setStatus={setStatus} searchLabel="Search exit reasons" addLabel="Add reason" onAdd={() => setEditing("new")} count={`${rows.length} of ${reasons.length}`} />
      <ResponsiveList
        rows={rows}
        getKey={(r) => r.id}
        onRowClick={setEditing}
        rowLabel={(r) => `Edit ${r.name}`}
        rowClassName={(r) => (r.isActive ? undefined : "opacity-60")}
        empty={reasons.length ? <NoMatch onClear={() => (setQ(""), setStatus("all"))} /> : <EmptyState icon={DoorOpen} title="Add reasons people leave, like Better opportunity or Relocation." action={<Button onClick={() => setEditing("new")}>Add reason</Button>} />}
        columns={[
          { key: "name", header: "Reason", cell: (r) => <span className="font-medium">{r.name}</span> },
          { key: "cat", header: "Category", cell: (r) => <StatusPill tone={CAT[r.category].tone}>{CAT[r.category].label}</StatusPill> },
          { key: "reg", header: "Regrettable", cell: (r) => (r.regrettable ? <StatusPill tone="warning">Regrettable</StatusPill> : <span className="text-fg-muted">No</span>) },
          { key: "status", header: "Status", cell: (r) => <ActivePill active={r.isActive} /> },
        ]}
        mobile={(r) => ({
          title: r.name,
          meta: (
            <>
              <StatusPill tone={CAT[r.category].tone}>{CAT[r.category].label}</StatusPill>
              {r.regrettable && <StatusPill tone="warning">Regrettable</StatusPill>}
              {!r.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? "Edit exit reason" : "Add exit reason"}
        action={saveExitReasonAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <LifecycleActions
              name={`"${cur.name}"`}
              active={cur.isActive}
              inUse={false}
              setActive={(active) => setExitReasonActiveAction({ id: cur.id, active })}
              remove={() => deleteExitReasonAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && (
          <>
            <TextField name="name" label="Reason" required defaultValue={cur?.name ?? ""} maxLength={80} placeholder="Better opportunity" />
            <SelectField name="category" label="Category" required defaultValue={cur?.category ?? "VOLUNTARY"} options={Object.entries(CAT).map(([value, c]) => ({ value, label: c.label }))} />
            <CheckField name="regrettable" label="Regrettable exit" defaultChecked={cur?.regrettable ?? false} hint="Tick when losing someone for this reason is a loss you'd want to prevent." />
          </>
        )}
      </EntityDrawer>
    </>
  );
}
