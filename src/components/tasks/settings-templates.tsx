"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { saveTemplateAction, setTemplateActiveAction } from "@/app/(app)/tasks/settings/actions";
import { ArchivedPill, EditSheet, ListCard, ListToolbar, useAction } from "./settings-lists";
import { PriorityTag } from "./shared";

type Tpl = SettingsBundle["templates"][number];
type Cat = SettingsBundle["categories"][number];
type Draft = Partial<Omit<Tpl, "checklist">> & { checklistText?: string };

const DUE_LABEL = (d: number) => (d === 0 ? "same day" : d === 1 ? "next day" : `after ${d} days`);

export function TemplatesSettings({ templates, categories }: { templates: Tpl[]; categories: Cat[] }) {
  const [edit, setEdit] = React.useState<Draft | null>(null);
  const a = useAction();
  const open = (t?: Tpl) =>
    setEdit(t ? { ...t, checklistText: t.checklist.join("\n") } : { priority: "NORMAL", dueDayOffset: 0, dueTime: "18:30", checklistText: "", proofRequired: false, verificationRequired: false });
  const save = () =>
    edit &&
    a.run(
      () =>
        saveTemplateAction({
          id: edit.id ?? null,
          name: edit.name ?? "",
          title: edit.title ?? "",
          description: edit.description ?? "",
          categoryId: edit.categoryId ?? "",
          priority: edit.priority ?? "NORMAL",
          estimatedMinutes: edit.estimatedMinutes ?? "",
          checklist: (edit.checklistText ?? "").split("\n"),
          proofRequired: !!edit.proofRequired,
          verificationRequired: !!edit.verificationRequired,
          dueDayOffset: edit.dueDayOffset ?? 0,
          dueTime: edit.dueTime ?? "18:30",
        }),
      () => setEdit(null),
    );

  return (
    <div className="flex flex-col gap-3">
      <ListToolbar count={templates.filter((t) => t.isActive).length} noun="active templates" onAdd={() => open()} addLabel="Add template" />
      {templates.length === 0 ? (
        <EmptyState title="No templates yet" action={<p className="max-w-md text-sm text-fg-muted">A template fills in the title, checklist and due time, so assigning routine work takes one tap.</p>} />
      ) : (
        <ListCard>
          {templates.map((t) => (
            <div key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t.name}</span>
                  <ArchivedPill active={t.isActive} />
                  {t.category ? <StatusPill tone="neutral">{t.category.name}</StatusPill> : null}
                  <PriorityTag priority={t.priority} />
                </div>
                <p className="mt-0.5 truncate text-sm text-fg-muted">{t.title}</p>
                <p className="text-xs text-fg-muted">
                  {t.checklist.length ? `${t.checklist.length} checklist items · ` : ""}Due {DUE_LABEL(t.dueDayOffset)}
                  {t.dueTime ? ` at ${t.dueTime}` : ""}
                  {t.proofRequired ? " · Photo proof" : ""}
                  {" · "}
                  <span className="tnum">{t.useCount}</span> uses{t.ruleCount ? ` · ${t.ruleCount} recurring` : ""}
                </p>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => open(t)}>
                  Edit
                </Button>
                <Button variant="ghost" size="sm" disabled={a.pending} onClick={() => a.run(() => setTemplateActiveAction(t.id, !t.isActive))}>
                  {t.isActive ? "Archive" : "Restore"}
                </Button>
              </div>
            </div>
          ))}
        </ListCard>
      )}

      <EditSheet open={!!edit} onOpenChange={(o) => !o && setEdit(null)} title={edit?.id ? "Edit template" : "Add template"} description="Supervisors pick templates on the Assign task screen." pending={a.pending} onSave={save}>
        <Field label="Template name" htmlFor="tp-name" error={a.errors.name} required>
          <Input id="tp-name" value={edit?.name ?? ""} onChange={(e) => setEdit((s) => ({ ...s, name: e.target.value }))} placeholder="e.g. Daily site progress report" />
        </Field>
        <Field label="Task title" htmlFor="tp-title" error={a.errors.title} required>
          <Input id="tp-title" value={edit?.title ?? ""} onChange={(e) => setEdit((s) => ({ ...s, title: e.target.value }))} />
        </Field>
        <Field label="Details" htmlFor="tp-desc" error={a.errors.description}>
          <Textarea id="tp-desc" rows={3} value={edit?.description ?? ""} onChange={(e) => setEdit((s) => ({ ...s, description: e.target.value }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category" htmlFor="tp-cat" error={a.errors.categoryId}>
            <Select id="tp-cat" value={edit?.categoryId ?? ""} onChange={(e) => setEdit((s) => ({ ...s, categoryId: e.target.value || null }))}>
              <option value="">None</option>
              {categories
                .filter((c) => c.isActive || c.id === edit?.categoryId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="tp-pri">
            <Select id="tp-pri" value={edit?.priority ?? "NORMAL"} onChange={(e) => setEdit((s) => ({ ...s, priority: e.target.value as Tpl["priority"] }))}>
              <option value="LOW">Low</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High</option>
            </Select>
          </Field>
          <Field label="Due" htmlFor="tp-due" error={a.errors.dueDayOffset}>
            <Select id="tp-due" value={String(edit?.dueDayOffset ?? 0)} onChange={(e) => setEdit((s) => ({ ...s, dueDayOffset: Number(e.target.value) }))}>
              {[0, 1, 2, 3, 5, 7, 14].map((d) => (
                <option key={d} value={d}>
                  {DUE_LABEL(d)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due time" htmlFor="tp-time" error={a.errors.dueTime}>
            <Input id="tp-time" type="time" className="tnum" value={edit?.dueTime ?? "18:30"} onChange={(e) => setEdit((s) => ({ ...s, dueTime: e.target.value }))} />
          </Field>
        </div>
        <Field label="Checklist" htmlFor="tp-check" hint="One item per line." error={a.errors.checklist}>
          <Textarea id="tp-check" rows={5} value={edit?.checklistText ?? ""} onChange={(e) => setEdit((s) => ({ ...s, checklistText: e.target.value }))} placeholder={"Photos of each floor\nLabour count\nMaterial received"} />
        </Field>
        <Checkbox label="Ask for a photo as proof" checked={!!edit?.proofRequired} onChange={(e) => setEdit((s) => ({ ...s, proofRequired: e.target.checked }))} />
        <Checkbox label="Supervisor checks it after Done" checked={!!edit?.verificationRequired} onChange={(e) => setEdit((s) => ({ ...s, verificationRequired: e.target.checked }))} />
      </EditSheet>
    </div>
  );
}
