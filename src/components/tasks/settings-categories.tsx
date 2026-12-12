"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Checkbox } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { saveCategoryAction, setCategoryActiveAction } from "@/app/(app)/tasks/settings/actions";
import { ArchivedPill, EditSheet, ListCard, ListToolbar, useAction } from "./settings-lists";

type Cat = SettingsBundle["categories"][number];
const COLOURS = ["#0B6E73", "#2563EB", "#7C3AED", "#DB2777", "#DC2626", "#EA580C", "#CA8A04", "#16A34A", "#475569"];
const VERIFY_LABEL: Record<string, string> = { OFF: "No check", OPTIONAL: "Check optional", REQUIRED: "Check required" };

export function CategoriesSettings({ categories }: { categories: Cat[] }) {
  const [edit, setEdit] = React.useState<Partial<Cat> | null>(null);
  const a = useAction();
  const save = () =>
    edit &&
    a.run(
      () => saveCategoryAction({ id: edit.id ?? null, name: edit.name ?? "", colour: edit.colour ?? COLOURS[0], defaultProofRequired: !!edit.defaultProofRequired, verificationMode: edit.verificationMode ?? "" }),
      () => setEdit(null),
    );

  return (
    <div className="flex flex-col gap-3">
      <ListToolbar count={categories.filter((c) => c.isActive).length} noun="active categories" onAdd={() => setEdit({ colour: COLOURS[0] })} addLabel="Add category" />
      {categories.length === 0 ? (
        <EmptyState title="No categories yet" action={<p className="max-w-md text-sm text-fg-muted">Categories help supervisors group work, like BOQ, Site inspection or Billing.</p>} />
      ) : (
        <ListCard>
          {categories.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: c.colour ?? "#0B6E73" }} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={c.isActive ? "font-medium" : "font-medium text-fg-muted line-through"}>{c.name}</span>
                  <ArchivedPill active={c.isActive} />
                </div>
                <p className="text-xs text-fg-muted">
                  <span className="tnum">{c.taskCount}</span> tasks
                  {c.department ? ` · ${c.department}` : ""}
                  {c.defaultProofRequired ? " · Photo proof by default" : ""}
                  {c.verificationMode ? ` · ${VERIFY_LABEL[c.verificationMode]}` : ""}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEdit(c)}>
                Edit
              </Button>
              <Button variant="ghost" size="sm" disabled={a.pending} onClick={() => a.run(() => setCategoryActiveAction(c.id, !c.isActive))}>
                {c.isActive ? "Archive" : "Restore"}
              </Button>
            </div>
          ))}
        </ListCard>
      )}

      <EditSheet open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit?.id ? "Edit category" : "Add category"} pending={a.pending} onSave={save}>
        <Field label="Name" htmlFor="cat-name" error={a.errors.name} required>
          <Input id="cat-name" value={edit?.name ?? ""} onChange={(e) => setEdit((s) => ({ ...s, name: e.target.value }))} placeholder="e.g. Site inspection" autoFocus />
        </Field>
        <Field label="Colour" hint="Shown as a dot next to the task.">
          <div className="flex flex-wrap gap-2">
            {COLOURS.map((col) => (
              <button
                key={col}
                type="button"
                aria-label={`Colour ${col}`}
                aria-pressed={edit?.colour === col}
                onClick={() => setEdit((s) => ({ ...s, colour: col }))}
                className="size-8 rounded-full ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-fg"
                style={{ background: col }}
              />
            ))}
          </div>
        </Field>
        <Field label="Supervisor check" htmlFor="cat-verify" hint="Leave as company default unless this kind of work always needs a check.">
          <Select id="cat-verify" value={edit?.verificationMode ?? ""} onChange={(e) => setEdit((s) => ({ ...s, verificationMode: (e.target.value || null) as Cat["verificationMode"] }))}>
            <option value="">Company default</option>
            <option value="OFF">No check</option>
            <option value="OPTIONAL">Check optional</option>
            <option value="REQUIRED">Check required</option>
          </Select>
        </Field>
        <Checkbox label="Ask for a photo as proof by default" checked={!!edit?.defaultProofRequired} onChange={(e) => setEdit((s) => ({ ...s, defaultProofRequired: e.target.checked }))} />
      </EditSheet>
    </div>
  );
}
