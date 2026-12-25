"use client";

import * as React from "react";
import { FolderKanban, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/misc";
import { formatDate, toDateInput } from "@/lib/utils";
import {
  addProjectMemberAction,
  deleteProjectAction,
  endProjectMemberAction,
  removeProjectMemberAction,
  deleteProjectGeofenceAction,
  saveProjectAction,
  saveProjectGeofenceAction,
  setProjectClosedAction,
} from "@/app/(app)/master-data/actions";
import type { GeofenceView } from "@/lib/attendance/geofences";
import { GeofencesPanel } from "./branches-geofences";
import { ConfirmAction, EntityDrawer, type ActionResult, FormField, FormProvider, FormSection, SelectField, TextField, useActionForm } from "./action-form";
import { EmployeePicker } from "./employee-picker";
import { FilterSelect, ListToolbar, ResponsiveList, SearchBox, matches } from "./responsive-list";

type Status = "PLANNED" | "ACTIVE" | "ON_HOLD" | "CLOSED";
type Member = {
  projectId: string;
  employeeId: string;
  fromDate: Date;
  toDate: Date | null;
  employee: { id: string; fullName: string; code: string; status: string; designation: { name: string } | null };
};
export type ProjectView = {
  id: string;
  code: string;
  name: string;
  clientName: string | null;
  branchId: string | null;
  branch: { id: string; name: string } | null;
  managerEmployeeId: string | null;
  manager: { id: string; fullName: string; code: string } | null;
  costCentreId: string | null;
  costCentre: { id: string; code: string; name: string } | null;
  startDate: Date | null;
  endDate: Date | null;
  status: Status;
  members: Member[];
  currentMemberCount: number;
  geofences: GeofenceView[];
};

const STATUS: Record<Status, { label: string; tone: "info" | "success" | "warning" | "neutral" }> = {
  PLANNED: { label: "Planned", tone: "info" },
  ACTIVE: { label: "Active", tone: "success" },
  ON_HOLD: { label: "On hold", tone: "warning" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

const dates = (p: ProjectView) => (p.startDate || p.endDate ? `${p.startDate ? formatDate(p.startDate) : "—"} to ${p.endDate ? formatDate(p.endDate) : "ongoing"}` : null);

export function ProjectsMaster({
  projects,
  branches,
  costCentres,
}: {
  projects: ProjectView[];
  branches: { id: string; name: string; code: string; isActive: boolean }[];
  costCentres: { id: string; code: string; name: string; isActive: boolean }[];
}) {
  const [editingId, setEditingId] = React.useState<string | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("open");
  const [branch, setBranch] = React.useState("");
  // Look the project up by id so the drawer shows fresh members after each change.
  const cur = editingId && editingId !== "new" ? (projects.find((p) => p.id === editingId) ?? null) : null;
  const rows = projects.filter(
    (p) =>
      matches(q, p.name, p.code, p.clientName, p.manager?.fullName) &&
      (status === "all" || (status === "open" ? p.status !== "CLOSED" : p.status === status)) &&
      (!branch || p.branchId === branch),
  );
  const usedBranches = branches.filter((b) => projects.some((p) => p.branchId === b.id));

  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Projects and sites that tasks and timesheets are booked to. Adding someone to a project doesn&apos;t change who they report to.</p>
      <ListToolbar count={`${rows.length} of ${projects.length}`}>
        <SearchBox value={q} onChange={setQ} placeholder="Search project, code, client or manager" label="Search projects" />
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <FilterSelect
            label="Status"
            value={status}
            onChange={setStatus}
            options={[{ value: "open", label: "Open (not closed)" }, ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label })), { value: "all", label: "All" }]}
          />
          <FilterSelect label="Branch" value={branch} onChange={setBranch} options={[{ value: "", label: "All branches" }, ...usedBranches.map((b) => ({ value: b.id, label: b.name }))]} />
        </div>
        <Button onClick={() => setEditingId("new")} className="sm:order-last">
          <Plus /> Add project
        </Button>
      </ListToolbar>
      <ResponsiveList
        rows={rows}
        getKey={(p) => p.id}
        onRowClick={(p) => setEditingId(p.id)}
        rowLabel={(p) => `Open ${p.name}`}
        rowClassName={(p) => (p.status === "CLOSED" ? "opacity-60" : undefined)}
        empty={
          projects.length ? (
            <EmptyState
              title="No projects for these filters."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQ("");
                    setStatus("all");
                    setBranch("");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState icon={FolderKanban} title="Add projects or sites so work and timesheets can be booked to them." action={<Button onClick={() => setEditingId("new")}>Add project</Button>} />
          )
        }
        columns={[
          {
            key: "name",
            header: "Project",
            cell: (p) => (
              <div className="min-w-0">
                <div className="font-medium">{p.name}</div>
                <div className="text-xs text-fg-muted">
                  {p.code}
                  {p.clientName ? ` · ${p.clientName}` : ""}
                </div>
              </div>
            ),
          },
          { key: "branch", header: "Site / branch", cell: (p) => <span className="text-fg-muted">{p.branch?.name ?? "—"}</span> },
          { key: "mgr", header: "Manager", cell: (p) => p.manager?.fullName ?? <span className="text-fg-muted">—</span> },
          { key: "dates", header: "Dates", cell: (p) => <span className="text-xs whitespace-nowrap text-fg-muted">{dates(p) ?? "—"}</span> },
          { key: "team", header: "Team", cell: (p) => <span className="tnum">{p.currentMemberCount || <span className="text-fg-muted">—</span>}</span> },
          { key: "status", header: "Status", cell: (p) => <StatusPill tone={STATUS[p.status].tone}>{STATUS[p.status].label}</StatusPill> },
        ]}
        mobile={(p) => ({
          title: p.name,
          subtitle: [p.code, p.clientName, p.branch?.name].filter(Boolean).join(" · "),
          meta: (
            <>
              <StatusPill tone={STATUS[p.status].tone}>{STATUS[p.status].label}</StatusPill>
              <span className="text-xs text-fg-muted">
                {p.currentMemberCount} {p.currentMemberCount === 1 ? "member" : "members"}
                {p.manager ? ` · ${p.manager.fullName}` : ""}
              </span>
            </>
          ),
        })}
      />

      <EntityDrawer
        open={editingId !== null}
        onOpenChange={(o) => !o && setEditingId(null)}
        title={cur ? "Edit project" : "Add project"}
        description={cur ? `${cur.name} · ${cur.code}` : undefined}
        action={saveProjectAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <>
              {cur.status === "CLOSED" ? (
                <ConfirmAction label="Reopen" title={`Reopen ${cur.name}?`} description="It becomes Active again and shows up in pickers for tasks and timesheets." confirmLabel="Reopen" run={() => setProjectClosedAction({ id: cur.id, closed: false })} onDone={() => setEditingId(null)} />
              ) : (
                <ConfirmAction
                  label="Close project"
                  title={`Close ${cur.name}?`}
                  description={`No new tasks or timesheet hours can be booked to it. ${cur.endDate ? "" : "Today becomes its end date. "}History stays. You can reopen it later.`}
                  confirmLabel="Close project"
                  run={() => setProjectClosedAction({ id: cur.id, closed: true })}
                  onDone={() => setEditingId(null)}
                />
              )}
              {cur.members.length === 0 && (
                <ConfirmAction label="Delete" danger title={`Delete ${cur.name}?`} description="No one has been on this project, so it will be removed for good." confirmLabel="Delete project" run={() => deleteProjectAction({ id: cur.id })} onDone={() => setEditingId(null)} />
              )}
            </>
          )
        }
        after={
          cur ? (
            <>
              <Members project={cur} />
              <GeofencesPanel owner={{ projectId: cur.id }} ownerName={cur.name} fences={cur.geofences} save={saveProjectGeofenceAction} remove={deleteProjectGeofenceAction} />
            </>
          ) : undefined
        }
      >
        {editingId && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_2fr]">
              <TextField name="code" label="Code" required defaultValue={cur?.code ?? ""} maxLength={20} autoCapitalize="characters" placeholder="PRJ-HJW-B" />
              <TextField name="name" label="Name" required defaultValue={cur?.name ?? ""} maxLength={160} placeholder="Hinjewadi Tower B" />
            </div>
            <TextField name="clientName" label="Client" defaultValue={cur?.clientName ?? ""} maxLength={160} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SelectField name="status" label="Status" required defaultValue={cur?.status ?? "ACTIVE"} options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))} />
              <SelectField
                name="branchId"
                label="Site / branch"
                defaultValue={cur?.branchId ?? ""}
                placeholder="None"
                options={branches.filter((b) => b.isActive || b.id === cur?.branchId).map((b) => ({ value: b.id, label: b.isActive ? b.name : `${b.name} (inactive)` }))}
              />
              <TextField name="startDate" label="Start date" type="date" defaultValue={toDateInput(cur?.startDate ? new Date(cur.startDate) : null)} />
              <TextField name="endDate" label="End date" type="date" defaultValue={toDateInput(cur?.endDate ? new Date(cur.endDate) : null)} hint="Leave empty if ongoing." />
            </div>
            <FormField name="managerEmployeeId" label="Project manager">
              <EmployeePicker name="managerEmployeeId" defaultValue={cur?.manager ? { id: cur.manager.id, name: cur.manager.fullName, code: cur.manager.code } : null} />
            </FormField>
            <SelectField
              name="costCentreId"
              label="Cost centre"
              defaultValue={cur?.costCentreId ?? ""}
              placeholder="None"
              options={costCentres.filter((c) => c.isActive || c.id === cur?.costCentreId).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
            />
          </>
        )}
      </EntityDrawer>
    </>
  );
}

function Members({ project: p }: { project: ProjectView }) {
  const [adding, setAdding] = React.useState(false);
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const current = p.members.filter((m) => !m.toDate || new Date(m.toDate) >= today);
  const past = p.members.filter((m) => m.toDate && new Date(m.toDate) < today);
  const key = (m: Member) => ({ projectId: m.projectId, employeeId: m.employeeId, fromDate: toDateInput(new Date(m.fromDate)) });

  return (
    <section className="mt-6 border-t border-border pt-4" aria-labelledby="members-h">
      <div className="mb-2 flex items-center justify-between">
        <h3 id="members-h" className="text-sm font-semibold">
          Team <span className="font-normal text-fg-muted">({current.length})</span>
        </h3>
        {!adding && p.status !== "CLOSED" && (
          <Button type="button" variant="tertiary" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add member
          </Button>
        )}
      </div>
      {adding && <AddMember projectId={p.id} onDone={() => setAdding(false)} />}
      {current.length === 0 && !adding ? (
        <EmptyState compact icon={FolderKanban} title="No one is on this project yet." />
      ) : (
        <ul className="divide-y divide-border">
          {current.map((m) => (
            <li key={`${m.employeeId}-${m.fromDate}`} className="flex min-h-14 items-center gap-3 py-2">
              <Avatar name={m.employee.fullName} size={32} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{m.employee.fullName}</div>
                <div className="truncate text-xs text-fg-muted">
                  {m.employee.designation?.name ?? m.employee.code} · since {formatDate(m.fromDate)}
                  {m.toDate ? ` · till ${formatDate(m.toDate)}` : ""}
                </div>
              </div>
              <ConfirmAction
                label="Take off"
                variant="ghost"
                size="sm"
                title={`Take ${m.employee.fullName} off ${p.name}?`}
                description="Their time on the project ends today. The history stays."
                confirmLabel="Take off"
                run={() => endProjectMemberAction(key(m))}
              />
              <RemoveMember name={m.employee.fullName} run={() => removeProjectMemberAction(key(m))} />
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer py-2 text-sm text-fg-muted">Earlier members ({past.length})</summary>
          <ul className="divide-y divide-border">
            {past.map((m) => (
              <li key={`${m.employeeId}-${m.fromDate}`} className="flex min-h-11 items-center gap-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{m.employee.fullName}</span>
                <span className="text-xs text-fg-muted">
                  {formatDate(m.fromDate)} to {formatDate(m.toDate)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function RemoveMember({ name, run }: { name: string; run: () => Promise<ActionResult> }) {
  return (
    <ConfirmAction
      label="Remove"
      variant="ghost"
      size="sm"
      danger
      title={`Remove ${name} from the team list?`}
      description="Use this only if they were added by mistake; it deletes the record. To end their time on the project, use Take off."
      confirmLabel="Remove"
      run={run}
    />
  );
}

function AddMember({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const { errors, pending, onSubmit } = useActionForm(addProjectMemberAction, { extra: { projectId }, onSuccess: onDone });
  const [today] = React.useState(() => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
  return (
    <FormProvider value={{ errors, pending, readOnly: false }}>
      <form onSubmit={onSubmit} noValidate className="mb-3 rounded-[10px] border border-border bg-subtle/40 p-3">
        <FormSection title="Add to team">
          <FormField name="employeeId" label="Employee" required>
            <EmployeePicker name="employeeId" id="member-picker" />
          </FormField>
          <TextField name="fromDate" label="From" type="date" defaultValue={today} />
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Adding…" : "Add to team"}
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
