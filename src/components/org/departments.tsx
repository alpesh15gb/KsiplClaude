"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Layers, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { deleteDepartmentAction, saveDepartmentAction } from "@/app/(app)/organization/departments/actions";
import { CheckField, ConfirmAction, EntityDrawer, FormField, FormSection, SelectField, TextAreaField, TextField } from "./action-form";
import { EmployeePicker } from "./employee-picker";
import { ActivePill, FilterSelect, ListToolbar, ResponsiveList, SearchBox, matches } from "./responsive-list";

export type DepartmentView = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  parentId: string | null;
  headId: string | null;
  head: { id: string; fullName: string; code: string; status: string } | null;
  costCentreId: string | null;
  costCentre: { id: string; code: string; name: string } | null;
  isActive: boolean;
  depth: number;
  childCount: number;
  headcount: number;
  totalHeadcount: number;
  ancestors: string[];
};

type Editing = { mode: "edit"; dept: DepartmentView } | { mode: "new"; parentId?: string } | null;

export function Departments({ departments, costCentres }: { departments: DepartmentView[]; costCentres: { id: string; code: string; name: string; isActive: boolean }[] }) {
  const [editing, setEditing] = React.useState<Editing>(null);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const byId = new Map(departments.map((d) => [d.id, d]));

  const statusOk = (d: DepartmentView) => status === "all" || (status === "active" ? d.isActive : !d.isActive);
  const searching = q.trim() !== "";
  const rows = departments.filter((d) =>
    searching ? matches(q, d.name, d.code, d.head?.fullName) && statusOk(d) : statusOk(d) && !d.ancestors.some((a) => collapsed.has(a)),
  );
  const parents = departments.filter((d) => d.childCount > 0);
  const toggle = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const path = (d: DepartmentView) => d.ancestors.map((a) => byId.get(a)?.name).filter(Boolean).join(" › ");
  const current = editing?.mode === "edit" ? editing.dept : null;

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setEditing({ mode: "new" })} className="w-full sm:w-auto">
          <Plus /> Add department
        </Button>
      </div>
      {departments.length > 0 && (
        <ListToolbar count={`${departments.filter((d) => d.isActive).length} active`}>
          <SearchBox value={q} onChange={setQ} placeholder="Search name, code or head" label="Search departments" />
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
          {!searching && parents.length > 0 && (
            <Button variant="tertiary" size="sm" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(parents.map((p) => p.id)))}>
              {collapsed.size ? "Expand all" : "Collapse all"}
            </Button>
          )}
        </ListToolbar>
      )}
      <ResponsiveList
        rows={rows}
        getKey={(d) => d.id}
        onRowClick={(d) => setEditing({ mode: "edit", dept: d })}
        rowLabel={(d) => `Edit ${d.name}`}
        rowClassName={(d) => (d.isActive ? undefined : "opacity-60")}
        empty={
          departments.length === 0 ? (
            <EmptyState icon={Layers} title="Add departments to group people into teams, like Accounts or Site Execution." action={<Button onClick={() => setEditing({ mode: "new" })}>Add department</Button>} />
          ) : (
            <EmptyState
              icon={Layers}
              title={searching ? `No department matches "${q}".` : "No departments with this status."}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQ("");
                    setStatus("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          )
        }
        columns={[
          {
            key: "name",
            header: "Department",
            cell: (d) => (
              <div className="flex items-center gap-1" style={{ paddingLeft: searching ? 0 : d.depth * 24 }}>
                {!searching && d.childCount > 0 ? (
                  <TreeToggle open={!collapsed.has(d.id)} name={d.name} onClick={() => toggle(d.id)} />
                ) : (
                  <span className="w-8 shrink-0" aria-hidden />
                )}
                <div className="min-w-0">
                  <div className="font-medium">{d.name}</div>
                  <div className="text-xs text-fg-muted">
                    {d.code}
                    {searching && d.ancestors.length ? ` · in ${path(d)}` : ""}
                  </div>
                </div>
              </div>
            ),
          },
          { key: "head", header: "Head", cell: (d) => (d.head ? <span>{d.head.fullName}</span> : <span className="text-fg-muted">Not set</span>) },
          { key: "cc", header: "Cost centre", cell: (d) => (d.costCentre ? <span className="text-fg-muted">{d.costCentre.code}</span> : <span className="text-fg-muted">—</span>) },
          { key: "people", header: "People", cell: (d) => <PeopleCount d={d} />, className: "whitespace-nowrap" },
          { key: "status", header: "Status", cell: (d) => <ActivePill active={d.isActive} /> },
        ]}
        mobile={(d) => ({
          leading: (
            <span className="flex shrink-0 items-center" style={{ paddingLeft: searching ? 0 : Math.min(d.depth, 4) * 16 }}>
              {!searching && d.childCount > 0 ? (
                <TreeToggle open={!collapsed.has(d.id)} name={d.name} onClick={() => toggle(d.id)} />
              ) : (
                <span className="w-8" aria-hidden />
              )}
            </span>
          ),
          title: d.name,
          subtitle: [d.code, d.head?.fullName ?? "No head"].join(" · "),
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <PeopleCount d={d} />
              </span>
              {!d.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />

      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? "Edit department" : "Add department"}
        description={current ? `${current.name} · ${current.code}` : editing?.mode === "new" && editing.parentId ? `Under ${byId.get(editing.parentId)?.name}` : undefined}
        action={saveDepartmentAction}
        extra={current ? { id: current.id } : undefined}
        secondary={
          current ? (
            <>
              {current.isActive && (
                <Button type="button" variant="secondary" onClick={() => setEditing({ mode: "new", parentId: current.id })}>
                  <Plus /> Sub-department
                </Button>
              )}
              {current.headcount === 0 && current.childCount === 0 && (
                <ConfirmAction
                  label="Delete"
                  danger
                  title={`Delete ${current.name}?`}
                  description="No one is in this department and it has no sub-departments, so it will be removed for good. To keep it for history, untick Active instead."
                  confirmLabel="Delete department"
                  run={() => deleteDepartmentAction({ id: current.id })}
                  onDone={() => setEditing(null)}
                />
              )}
            </>
          ) : undefined
        }
      >
        {editing && (
          <DepartmentFields
            key={current?.id ?? `new-${editing.mode === "new" ? editing.parentId ?? "" : ""}`}
            dept={current}
            parentId={editing.mode === "new" ? editing.parentId : current?.parentId ?? undefined}
            departments={departments}
            costCentres={costCentres}
          />
        )}
      </EntityDrawer>
    </>
  );
}

function TreeToggle({ open, name, onClick }: { open: boolean; name: string; onClick: () => void }) {
  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        }
      }}
      className="flex size-8 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-subtle hover:text-fg"
    >
      {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
    </span>
  );
}

function PeopleCount({ d }: { d: DepartmentView }) {
  if (d.totalHeadcount === 0) return <span className="text-fg-muted">—</span>;
  return (
    <span className="tnum">
      {d.headcount}
      {d.totalHeadcount !== d.headcount && <span className="text-fg-muted"> ({d.totalHeadcount} with sub-depts)</span>}
    </span>
  );
}

function DepartmentFields({
  dept: d,
  parentId,
  departments,
  costCentres,
}: {
  dept: DepartmentView | null;
  parentId?: string;
  departments: DepartmentView[];
  costCentres: { id: string; code: string; name: string; isActive: boolean }[];
}) {
  // A department can't move under itself or anything below it.
  const parentOptions = departments
    .filter((x) => !d || (x.id !== d.id && !x.ancestors.includes(d.id)))
    .filter((x) => x.isActive || x.id === parentId)
    .map((x) => ({ value: x.id, label: `${"  ".repeat(x.depth)}${x.depth ? "└ " : ""}${x.name}${x.isActive ? "" : " (inactive)"}` }));
  return (
    <>
      <FormSection title="Details">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
          <TextField name="code" label="Code" required defaultValue={d?.code ?? ""} maxLength={20} autoCapitalize="characters" placeholder="ACC" />
          <TextField name="name" label="Name" required defaultValue={d?.name ?? ""} maxLength={120} placeholder="Accounts" />
        </div>
        <TextAreaField name="description" label="Description" defaultValue={d?.description ?? ""} maxLength={300} rows={2} className="[&_textarea]:min-h-16" />
        <SelectField
          name="parentId"
          label="Parent department"
          defaultValue={parentId ?? ""}
          placeholder="None (top level)"
          options={parentOptions}
          hint="Nest a department under another, e.g. QS: Residential under Quantity Surveying."
        />
        {d && <CheckField name="isActive" label="Active" defaultChecked={d.isActive} hint="You can deactivate only when no active employee or sub-department is in it." />}
      </FormSection>
      <FormSection title="Head and costs">
        <FormField name="headId" label="Department head" hint="Optional. Shown on the org chart; doesn't change anyone's reporting manager.">
          <EmployeePicker name="headId" defaultValue={d?.head ? { id: d.head.id, name: d.head.fullName, code: d.head.code } : null} />
        </FormField>
        <SelectField
          name="costCentreId"
          label="Default cost centre"
          defaultValue={d?.costCentreId ?? ""}
          placeholder="None"
          options={costCentres.filter((c) => c.isActive || c.id === d?.costCentreId).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}${c.isActive ? "" : " (inactive)"}` }))}
          hint="New joiners in this department get this cost centre by default."
        />
      </FormSection>
    </>
  );
}

