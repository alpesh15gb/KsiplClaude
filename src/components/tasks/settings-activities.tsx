"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Checkbox } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { saveActivityTypeAction, setActivityActiveAction } from "@/app/(app)/tasks/settings/actions";
import { ArchivedPill, EditSheet, ListCard, ListToolbar, useAction } from "./settings-lists";

type Act = SettingsBundle["activities"][number];

export function ActivitiesSettings({ activities, policy }: { activities: Act[]; policy: { mode: string; billableEnabled: boolean } }) {
  const [edit, setEdit] = React.useState<Partial<Act> | null>(null);
  const a = useAction();
  const save = () =>
    edit &&
    a.run(
      () => saveActivityTypeAction({ id: edit.id ?? null, code: edit.code ?? "", name: edit.name ?? "", billable: !!edit.billable, unit: edit.unit ?? "", isActive: edit.isActive ?? true }),
      () => setEdit(null),
    );

  return (
    <div className="flex flex-col gap-3">
      {policy.mode === "OFF" ? <p className="rounded-[10px] bg-warning-soft px-4 py-3 text-sm text-warning">Timesheets are off. Turn them on in the Timesheets tab to use activities.</p> : null}
      <ListToolbar count={activities.filter((x) => x.isActive).length} noun="activities in use" onAdd={() => setEdit({ billable: false, isActive: true })} addLabel="Add activity" />
      {activities.length === 0 ? (
        <EmptyState title="No activities yet" action={<p className="max-w-md text-sm text-fg-muted">Activities like Site visit, Meetings or Shuttering let people log hours that aren&apos;t tied to a task.</p>} />
      ) : (
        <ListCard>
          {activities.map((x) => (
            <div key={x.id} className="flex items-center gap-3 px-4 py-3">
              <span className="tnum w-16 shrink-0 rounded-md bg-subtle px-2 py-1 text-center text-xs font-medium text-fg-muted">{x.code}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{x.name}</span>
                  <ArchivedPill active={x.isActive} />
                  {policy.billableEnabled && x.billable ? <StatusPill tone="info">Billable</StatusPill> : null}
                </div>
                <p className="text-xs text-fg-muted">
                  <span className="tnum">{x.entryCount}</span> entries{x.unit ? ` · counted in ${x.unit}` : ""}
                  {x.department ? ` · ${x.department}` : ""}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEdit(x)}>
                Edit
              </Button>
              <Button variant="ghost" size="sm" disabled={a.pending} onClick={() => a.run(() => setActivityActiveAction(x.id, !x.isActive))}>
                {x.isActive ? "Archive" : "Restore"}
              </Button>
            </div>
          ))}
        </ListCard>
      )}

      <EditSheet open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit?.id ? "Edit activity" : "Add activity"} pending={a.pending} onSave={save}>
        <div className="grid grid-cols-[7rem_1fr] gap-3">
          <Field label="Code" htmlFor="act-code" error={a.errors.code} required>
            <Input id="act-code" className="uppercase" value={edit?.code ?? ""} onChange={(e) => setEdit((s) => ({ ...s, code: e.target.value.toUpperCase() }))} placeholder="SITE" />
          </Field>
          <Field label="Name" htmlFor="act-name" error={a.errors.name} required>
            <Input id="act-name" value={edit?.name ?? ""} onChange={(e) => setEdit((s) => ({ ...s, name: e.target.value }))} placeholder="Site visit" />
          </Field>
        </div>
        <Field label="Unit (optional)" htmlFor="act-unit" hint="For site work counted in units, like sqm or cum." error={a.errors.unit}>
          <Input id="act-unit" value={edit?.unit ?? ""} onChange={(e) => setEdit((s) => ({ ...s, unit: e.target.value }))} />
        </Field>
        {policy.billableEnabled ? <Checkbox label="Billable to the client" checked={!!edit?.billable} onChange={(e) => setEdit((s) => ({ ...s, billable: e.target.checked }))} /> : null}
      </EditSheet>
    </div>
  );
}
