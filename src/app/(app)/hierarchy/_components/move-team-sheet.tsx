"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import { toast } from "@/components/ui/toaster";
import { formatDate } from "@/lib/utils";
import { reportingBlockReason } from "@/lib/services/hierarchy-core";
import type { ReportingLinesData } from "@/lib/services/hierarchy-service";
import { moveTeamAction } from "../actions";
import { PersonPicker, type PickerOption } from "./person-picker";

export function MoveTeamSheet({
  open,
  onOpenChange,
  data,
  initialFromId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: ReportingLinesData;
  initialFromId?: string | null;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title="Move team" description="Move everyone who reports to one person to someone else, for example when a supervisor leaves.">
        {open && <MoveForm key={initialFromId ?? "none"} data={data} initialFromId={initialFromId ?? null} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function MoveForm({ data, initialFromId, onDone }: { data: ReportingLinesData; initialFromId: string | null; onDone: () => void }) {
  const router = useRouter();
  const [fromId, setFromId] = React.useState<string>(initialFromId ?? "");
  const [toId, setToId] = React.useState<string | null>(null);
  const [includeDotted, setIncludeDotted] = React.useState(false);
  const [date, setDate] = React.useState(data.today);
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [skipped, setSkipped] = React.useState<{ name: string; reason: string }[] | null>(null);
  const [pending, startTransition] = React.useTransition();

  const shortName = React.useCallback((id: string) => data.people[id]?.shortName ?? "someone", [data.people]);

  // Anyone with at least one current direct or dotted report, including people who left.
  const managers = React.useMemo(() => {
    const counts = new Map<string, { direct: number; dotted: number }>();
    for (const r of data.rows) {
      if (r.reportingManagerId) {
        const c = counts.get(r.reportingManagerId) ?? { direct: 0, dotted: 0 };
        c.direct++;
        counts.set(r.reportingManagerId, c);
      }
      if (r.dottedLineManagerId) {
        const c = counts.get(r.dottedLineManagerId) ?? { direct: 0, dotted: 0 };
        c.dotted++;
        counts.set(r.dottedLineManagerId, c);
      }
    }
    return [...counts.entries()]
      .map(([id, c]) => ({ id, ...c, person: data.people[id] }))
      .filter((m) => m.person)
      .sort((a, b) => a.person.name.localeCompare(b.person.name));
  }, [data.rows, data.people]);

  const reports = data.rows.filter((r) => r.reportingManagerId === fromId);
  const dottedReports = includeDotted ? data.rows.filter((r) => r.dottedLineManagerId === fromId) : [];

  const options: PickerOption[] = data.rows
    .filter((r) => r.id !== fromId)
    .map((r) => ({
      id: r.id,
      name: r.name,
      subtitle: [r.designation, r.department].filter(Boolean).join(" · ") || null,
      meta: r.directCount ? `Team of ${r.directCount}` : null,
      tag: r.status === "ON_NOTICE" ? { text: "On notice", tone: "warning" as const } : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const check = (empId: string, dotted: boolean): string | null => {
    if (!toId) return null;
    if (dotted) return data.rows.find((r) => r.id === empId)?.reportingManagerId === toId ? `${shortName(toId)} is already their reporting manager.` : empId === toId ? "Can't be their own dotted-line manager." : null;
    return reportingBlockReason(data.edges, empId, toId, shortName);
  };
  const preview = [
    ...reports.map((r) => ({ row: r, dotted: false, reason: check(r.id, false) })),
    ...dottedReports.map((r) => ({ row: r, dotted: true, reason: check(r.id, true) })),
  ];
  const movable = preview.filter((p) => !p.reason).length;
  const future = date > data.today;

  function submit() {
    if (!fromId || !toId) return;
    setError(null);
    startTransition(async () => {
      const res = await moveTeamAction({ fromManagerId: fromId, toManagerId: toId, effectiveFrom: date, reason, includeDotted });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Team moved");
      router.refresh();
      if (res.data.skipped.length) setSkipped(res.data.skipped);
      else onDone();
    });
  }

  if (skipped) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">The rest of the team was moved. These people were left as they were:</p>
        <ul className="flex flex-col gap-2">
          {skipped.map((s) => (
            <li key={s.name} className="rounded-[6px] border border-border px-3 py-2 text-sm">
              <div className="font-medium">{s.name}</div>
              <div className="text-xs text-danger">{s.reason}</div>
            </li>
          ))}
        </ul>
        <Button onClick={onDone}>Done</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Field label="Whose team?" htmlFor="move-from" required>
        <Select
          id="move-from"
          value={fromId}
          onChange={(e) => {
            setFromId(e.target.value);
            if (e.target.value === toId) setToId(null);
          }}
        >
          <option value="">Pick a manager</option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.person.name}
              {m.person.status === "EXITED" ? " (left)" : m.person.status === "ON_NOTICE" ? " (on notice)" : ""} — {m.direct} direct
              {m.dotted ? `, ${m.dotted} dotted` : ""}
            </option>
          ))}
        </Select>
      </Field>

      {fromId && (
        <>
          <Checkbox label="Also move dotted-line reports" checked={includeDotted} onChange={(e) => setIncludeDotted(e.target.checked)} />

          <Field label="Move them to" htmlFor="move-to" required>
            <PersonPicker id="move-to" options={options} value={toId} onChange={setToId} />
          </Field>

          <div className="flex flex-col gap-2">
            <div className="text-[13px] font-medium">
              {toId ? `${movable} of ${preview.length} will move` : `${preview.length} ${preview.length === 1 ? "person" : "people"} in this team`}
            </div>
            <ul className="flex flex-col divide-y divide-border rounded-[6px] border border-border">
              {preview.length === 0 && <li className="px-3 py-4 text-sm text-fg-muted">Nobody reports to this person right now.</li>}
              {preview.map((p) => (
                <li key={`${p.row.id}-${p.dotted}`} className="flex items-start gap-3 px-3 py-2.5">
                  <Avatar name={p.row.name} size={32} />
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="truncate font-medium">
                      {p.row.name}
                      {p.dotted && <span className="ml-1 text-xs font-normal text-fg-muted">(dotted line)</span>}
                    </div>
                    {p.reason ? (
                      <div className="text-xs text-danger">Stays put: {p.reason}</div>
                    ) : toId ? (
                      <div className="flex items-center gap-1 text-xs text-fg-muted">
                        {shortName(fromId)} <ArrowRight className="size-3" aria-hidden /> {shortName(toId)}
                      </div>
                    ) : (
                      <div className="truncate text-xs text-fg-muted">{p.row.designation ?? "—"}</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <Field
            label="Effective from"
            htmlFor="move-date"
            required
            hint={future ? `Scheduled: applied automatically on ${formatDate(date)}.` : "Today or an earlier date in this payroll month applies straight away."}
            error={date < data.earliest ? `Pick ${formatDate(data.earliest)} or later.` : undefined}
          >
            <Input id="move-date" type="date" value={date} min={data.earliest} onChange={(e) => setDate(e.target.value || data.today)} />
          </Field>

          <Field label="Reason" htmlFor="move-reason">
            <Textarea id="move-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="For example: Mahesh is leaving; Imran takes over his site team" />
          </Field>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-[6px] bg-danger-soft px-3 py-2.5 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="sticky bottom-0 -mx-4 flex flex-col-reverse gap-2 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6">
        <Button variant="secondary" type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={!fromId || !toId || movable === 0 || date < data.earliest || pending} onClick={submit}>
          {pending ? "Moving…" : future ? `Schedule ${movable} for ${formatDate(date)}` : `Move ${movable} now`}
        </Button>
      </div>
    </div>
  );
}
