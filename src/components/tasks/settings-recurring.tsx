"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { setRecurringPausedAction } from "@/app/(app)/tasks/settings/actions";
import { ListCard, useAction } from "./settings-lists";
import { formatShortDate, PriorityTag, to12h } from "./shared";

type Rule = SettingsBundle["rules"][number];

export function RecurringSettings({ rules, nextOn, today }: { rules: Rule[]; nextOn: Record<string, string | null>; today: string }) {
  const a = useAction();
  if (rules.length === 0) {
    return <EmptyState title="No recurring tasks yet" action={<p className="max-w-md text-sm text-fg-muted">Supervisors set these up from Assign task by choosing Repeat, for example a daily site progress report.</p>} />;
  }
  const active = rules.filter((r) => !r.paused).length;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">
        <span className="tnum font-medium text-fg">{active}</span> running · <span className="tnum">{rules.length - active}</span> paused
      </p>
      <ListCard>
        {rules.map((r) => {
          const next = nextOn[r.id];
          return (
            <div key={r.id} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.title}</span>
                  {r.paused ? <StatusPill tone="warning">Paused</StatusPill> : <StatusPill tone="success">Running</StatusPill>}
                  <PriorityTag priority={r.priority} />
                </div>
                <p className="mt-0.5 text-sm text-fg-muted">
                  {r.schedule}
                  {r.dueTime ? `, due ${to12h(r.dueTime)}` : ""}
                  {r.skipNonWorkingDays ? " · skips week offs and holidays" : ""}
                  {r.project ? ` · ${r.project.code}` : ""}
                </p>
                <p className="text-xs text-fg-muted">
                  Set up by {r.createdBy ?? "someone who has left"}
                  {r.lastGeneratedOn ? ` · last created ${formatShortDate(r.lastGeneratedOn)}` : ""}
                  {!r.paused && next ? ` · next ${next === today ? "today" : formatShortDate(next)}` : ""}
                  {r.endDate ? ` · ends ${formatShortDate(r.endDate, true)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex -space-x-2" aria-label={`${r.assignees.length} people: ${r.assignees.map((p) => p.name).join(", ")}`}>
                  {r.assignees.slice(0, 4).map((p) => (
                    <span key={p.id} title={p.name} className="rounded-full ring-2 ring-surface">
                      <Avatar name={p.name} src={p.photoUrl} size={28} />
                    </span>
                  ))}
                  {r.assignees.length > 4 ? <span className="tnum grid size-7 place-items-center rounded-full bg-subtle text-xs ring-2 ring-surface">+{r.assignees.length - 4}</span> : null}
                </div>
                <Button variant={r.paused ? "secondary" : "ghost"} size="sm" disabled={a.pending} onClick={() => a.run(() => setRecurringPausedAction(r.id, !r.paused))}>
                  {r.paused ? "Resume" : "Pause"}
                </Button>
              </div>
            </div>
          );
        })}
      </ListCard>
    </div>
  );
}
