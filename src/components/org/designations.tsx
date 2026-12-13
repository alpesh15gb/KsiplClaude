"use client";

import * as React from "react";
import { BadgeCheck, Info, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { deleteDesignationAction, saveDesignationAction } from "@/app/(app)/organization/designations/actions";
import { CheckField, ConfirmAction, EntityDrawer, SelectField, TextField } from "./action-form";
import { ActivePill, FilterSelect, Headcount, ListToolbar, ResponsiveList, SearchBox, matches } from "./responsive-list";

export type DesignationView = {
  id: string;
  name: string;
  code: string | null;
  level: number;
  defaultGradeId: string | null;
  defaultGrade: { id: string; name: string } | null;
  isActive: boolean;
  headcount: number;
};

export const LEVEL_HELP = "Level decides the default order in the org chart and approval routing; any reporting line can still be set per person.";

export function Designations({ designations, grades }: { designations: DesignationView[]; grades: { id: string; name: string; isActive: boolean }[] }) {
  const [editing, setEditing] = React.useState<DesignationView | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = designations.filter((d) => matches(q, d.name, d.code) && (status === "all" || (status === "active" ? d.isActive : !d.isActive)));
  const nextLevel = designations.length ? Math.max(...designations.map((d) => d.level)) : 1;

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="flex max-w-2xl items-start gap-2 rounded-[6px] bg-info-soft px-3 py-2 text-sm text-info">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Level 1 is the top. {LEVEL_HELP}</span>
        </p>
        <Button onClick={() => setEditing("new")} className="w-full shrink-0 sm:w-auto">
          <Plus /> Add designation
        </Button>
      </div>
      {designations.length > 0 && (
        <ListToolbar count={`${rows.length} of ${designations.length}`}>
          <SearchBox value={q} onChange={setQ} placeholder="Search designation or code" label="Search designations" />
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
        </ListToolbar>
      )}
      <ResponsiveList
        rows={rows}
        getKey={(d) => d.id}
        onRowClick={(d) => setEditing(d)}
        rowLabel={(d) => `Edit ${d.name}`}
        rowClassName={(d) => (d.isActive ? undefined : "opacity-60")}
        empty={
          designations.length === 0 ? (
            <EmptyState icon={BadgeCheck} title="Add job titles like Managing Director, Site Supervisor or Accountant." action={<Button onClick={() => setEditing("new")}>Add designation</Button>} />
          ) : (
            <EmptyState
              icon={BadgeCheck}
              title="No designations match these filters."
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
          { key: "level", header: "Level", cell: (d) => <LevelBadge level={d.level} />, className: "w-20" },
          {
            key: "name",
            header: "Designation",
            cell: (d) => (
              <div>
                <div className="font-medium">{d.name}</div>
                {d.code && <div className="text-xs text-fg-muted">{d.code}</div>}
              </div>
            ),
          },
          { key: "grade", header: "Default grade", cell: (d) => (d.defaultGrade ? d.defaultGrade.name : <span className="text-fg-muted">—</span>) },
          { key: "people", header: "People", cell: (d) => <Headcount n={d.headcount} />, className: "whitespace-nowrap" },
          { key: "status", header: "Status", cell: (d) => <ActivePill active={d.isActive} /> },
        ]}
        mobile={(d) => ({
          leading: <LevelBadge level={d.level} />,
          title: d.name,
          subtitle: [d.code, d.defaultGrade ? `Grade ${d.defaultGrade.name}` : null].filter(Boolean).join(" · ") || undefined,
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={d.headcount} />
              </span>
              {!d.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />

      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? "Add designation" : "Edit designation"}
        description={editing && editing !== "new" ? editing.name : undefined}
        action={saveDesignationAction}
        extra={editing && editing !== "new" ? { id: editing.id } : undefined}
        secondary={
          editing && editing !== "new" && editing.headcount === 0 ? (
            <ConfirmAction
              label="Delete"
              danger
              title={`Delete ${editing.name}?`}
              description="No one holds this designation, so it will be removed for good. To keep it on past records, untick Active instead."
              confirmLabel="Delete designation"
              run={() => deleteDesignationAction({ id: editing.id })}
              onDone={() => setEditing(null)}
            />
          ) : undefined
        }
      >
        {editing && (
          <>
            <TextField name="name" label="Designation" required defaultValue={editing === "new" ? "" : editing.name} maxLength={120} placeholder="Site Supervisor" />
            <div className="grid grid-cols-2 gap-4">
              <TextField name="code" label="Code" defaultValue={editing === "new" ? "" : (editing.code ?? "")} maxLength={20} autoCapitalize="characters" placeholder="SSUP" />
              <TextField
                name="level"
                label="Level"
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                defaultValue={editing === "new" ? nextLevel : editing.level}
              />
            </div>
            <p className="-mt-2 text-xs text-fg-muted">1 = top (e.g. Managing Director). {LEVEL_HELP}</p>
            <SelectField
              name="defaultGradeId"
              label="Default grade"
              placeholder="None"
              defaultValue={editing === "new" ? "" : (editing.defaultGradeId ?? "")}
              options={grades.filter((g) => g.isActive || (editing !== "new" && g.id === editing.defaultGradeId)).map((g) => ({ value: g.id, label: g.isActive ? g.name : `${g.name} (inactive)` }))}
              hint="Suggested when someone is given this designation. Manage grades in Master data."
            />
            {editing !== "new" && <CheckField name="isActive" label="Active" defaultChecked={editing.isActive} hint="Inactive designations disappear from pickers but stay on past records." />}
          </>
        )}
      </EntityDrawer>
    </>
  );
}

function LevelBadge({ level }: { level: number }) {
  return (
    <span className="tnum inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary" aria-label={`Level ${level}`}>
      L{level}
    </span>
  );
}
