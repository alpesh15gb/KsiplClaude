"use client";

// Checklist on the task detail page (spec §7.5 I): tap to tick, progress
// bar, add an item. Ticks show at once and roll back if the save fails.
import * as React from "react";
import { Check, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { addChecklistItemAction, toggleChecklistAction } from "@/app/(app)/tasks/actions";
import { SectionTitle, ThinProgress } from "./task-ui";

type Item = { id: string; text: string; isDone: boolean };

export function TaskChecklist({ taskId, items, canToggle, canAdd, required }: { taskId: string; items: Item[]; canToggle: boolean; canAdd: boolean; required: boolean }) {
  // Local overrides on top of server data, cleared once the server agrees.
  const [pending, setPending] = React.useState<Record<string, boolean>>({});
  const [text, setText] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [showAdd, setShowAdd] = React.useState(false);

  const view = items.map((i) => (i.id in pending ? { ...i, isDone: pending[i.id] } : i));
  const done = view.filter((i) => i.isDone).length;

  async function toggle(item: Item) {
    const next = !item.isDone;
    setPending((p) => ({ ...p, [item.id]: next }));
    const r = await toggleChecklistAction(item.id, next);
    setPending((p) => {
      const n = { ...p };
      delete n[item.id];
      return n;
    });
    if (!r.ok) toast.error(r.error);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setAdding(true);
    const r = await addChecklistItemAction(taskId, text);
    setAdding(false);
    if (!r.ok) return toast.error(r.error);
    setText("");
  }

  if (!items.length && !canAdd) return null;

  return (
    <section className="flex flex-col gap-3">
      <SectionTitle
        title="Checklist"
        meta={items.length ? `${done} of ${items.length}` : undefined}
        action={
          canAdd && !showAdd && items.length > 0 ? (
            <Button variant="tertiary" size="sm" onClick={() => setShowAdd(true)}>
              <Plus /> Add item
            </Button>
          ) : null
        }
      />
      {items.length > 0 && (
        <>
          <ThinProgress value={done} max={items.length} tone={done === items.length ? "success" : "primary"} label="Checklist progress" />
          {required && done < items.length && <p className="text-xs text-fg-muted">Every item must be ticked before the task can be marked done.</p>}
          <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border">
            {view.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  disabled={!canToggle}
                  onClick={() => toggle(i)}
                  aria-pressed={i.isDone}
                  className={cn("flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors", canToggle ? "hover:bg-subtle" : "cursor-default")}
                >
                  <span
                    aria-hidden
                    className={cn("flex size-5 shrink-0 items-center justify-center rounded-[5px] border-2 transition-colors", i.isDone ? "border-success bg-success text-white" : "border-border")}
                  >
                    {i.isDone && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                  <span className={cn("min-w-0 break-words", i.isDone && "text-fg-muted line-through")}>{i.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {canAdd && (showAdd || items.length === 0) && (
        <form onSubmit={add} className="flex gap-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={items.length ? "Another item" : "Add a checklist item"} maxLength={200} aria-label="New checklist item" autoFocus={showAdd} />
          <Button type="submit" variant="secondary" disabled={adding || !text.trim()} className="shrink-0">
            <Plus /> Add
          </Button>
        </form>
      )}
    </section>
  );
}
