"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { LineType } from "@prisma/client";
import { CalendarClock } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn, formatDate } from "@/lib/utils";
import { reportingBlockReason, type ReportingRow } from "@/lib/services/hierarchy-core";
import type { ReportingLinesData } from "@/lib/services/hierarchy-service";
import { changeManagerAction } from "../actions";
import { PersonPicker, type PickerOption } from "./person-picker";

export function ChangeManagerSheet({
  open,
  onOpenChange,
  employee,
  initialLineType = "REPORTING",
  data,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  employee: ReportingRow | null;
  initialLineType?: LineType;
  data: ReportingLinesData;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {employee && (
        <SheetContent title="Change manager" description={`${employee.name} · ${employee.designation ?? "No designation"}`}>
          <ChangeForm key={`${employee.id}-${initialLineType}`} employee={employee} initialLineType={initialLineType} data={data} onDone={() => onOpenChange(false)} />
        </SheetContent>
      )}
    </Sheet>
  );
}

function ChangeForm({
  employee,
  initialLineType,
  data,
  onDone,
}: {
  employee: ReportingRow;
  initialLineType: LineType;
  data: ReportingLinesData;
  onDone: () => void;
}) {
  const router = useRouter();
  const [lineType, setLineType] = React.useState<LineType>(initialLineType);
  const currentId = lineType === "REPORTING" ? employee.reportingManagerId : employee.dottedLineManagerId;
  const [managerId, setManagerId] = React.useState<string | null | undefined>(undefined);
  const [date, setDate] = React.useState(data.today);
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const shortName = React.useCallback((id: string) => data.people[id]?.shortName ?? "someone", [data.people]);
  const current = currentId ? data.people[currentId] : null;
  const isTop = data.topIds.includes(employee.id);

  const options: PickerOption[] = React.useMemo(() => {
    return data.rows
      .filter((r) => r.id !== employee.id && r.id !== currentId)
      .map((r) => {
        let blockedReason: string | null = null;
        if (lineType === "REPORTING") blockedReason = reportingBlockReason(data.edges, employee.id, r.id, shortName);
        else if (r.id === employee.reportingManagerId) blockedReason = `${r.shortName} is already ${employee.shortName}'s reporting manager.`;
        return {
          id: r.id,
          name: r.name,
          subtitle: [r.designation, r.department].filter(Boolean).join(" · ") || null,
          meta: r.directCount ? `Team of ${r.directCount}` : null,
          blockedReason,
          tag: r.status === "ON_NOTICE" ? { text: "On notice", tone: "warning" as const } : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data.rows, data.edges, employee, currentId, lineType, shortName]);

  const scheduled = data.scheduled.filter((s) => s.employeeId === employee.id && s.lineType === lineType);
  const future = date > data.today;
  const chosen = managerId === undefined ? undefined : managerId;
  const canSave = chosen !== undefined && date >= data.earliest && !pending;

  function submit() {
    if (chosen === undefined) return;
    setError(null);
    startTransition(async () => {
      const res = await changeManagerAction({ employeeId: employee.id, lineType, newManagerId: chosen, effectiveFrom: date, reason });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.message ?? "Saved");
      onDone();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[13px] font-medium">Which line?</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {(["REPORTING", "DOTTED"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={lineType === t}
              onClick={() => {
                setLineType(t);
                setManagerId(undefined);
                setError(null);
              }}
              className={cn(
                "min-h-12 rounded-[6px] border px-3 py-2 text-left text-sm",
                lineType === t ? "border-primary bg-primary-soft font-medium text-primary" : "border-border hover:bg-subtle",
              )}
            >
              {t === "REPORTING" ? "Reporting manager" : "Dotted-line manager"}
              <span className="block text-xs font-normal text-fg-muted">{t === "REPORTING" ? "Approvals and team scope" : "Can view and assign work"}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="rounded-[6px] bg-subtle px-3 py-2.5 text-sm">
        <span className="text-fg-muted">Now: </span>
        {current ? (
          <span className="font-medium">
            {current.name}
            {current.status !== "ACTIVE" && current.status !== "INVITED" && (
              <span className="text-danger"> ({current.status === "ON_NOTICE" ? "on notice" : "has left"})</span>
            )}
          </span>
        ) : (
          <span className="font-medium">{lineType === "REPORTING" ? (isTop ? "Nobody (top of the chart)" : "Nobody") : "No dotted-line manager"}</span>
        )}
      </div>

      <Field label={lineType === "REPORTING" ? "New reporting manager" : "New dotted-line manager"} htmlFor="mgr-search" required>
        <PersonPicker
          id="mgr-search"
          options={options}
          value={chosen ?? null}
          onChange={(id) => {
            setManagerId(id);
            setError(null);
          }}
          emptyOption={
            currentId
              ? lineType === "DOTTED"
                ? { label: "No dotted-line manager", description: "Remove the dotted line" }
                : { label: "No reporting manager", description: "Only for the top of the chart, usually the MD" }
              : undefined
          }
          hiddenNote={
            lineType === "REPORTING"
              ? (n) => `${n} ${n === 1 ? "person is" : "people are"} hidden because they report to ${employee.shortName}. Search to see why.`
              : undefined
          }
        />
        {chosen === null && lineType === "REPORTING" && (
          <p className="text-xs text-warning">{employee.shortName} will have no manager. Their requests will go to the HR Admin queue.</p>
        )}
      </Field>

      <Field
        label="Effective from"
        htmlFor="mgr-date"
        required
        hint={future ? `Scheduled: applied automatically on ${formatDate(date)}.` : "Today or an earlier date in this payroll month applies straight away."}
        error={date < data.earliest ? `Pick ${formatDate(data.earliest)} or later.` : undefined}
      >
        <Input id="mgr-date" type="date" value={date} min={data.earliest} onChange={(e) => setDate(e.target.value || data.today)} />
      </Field>

      {scheduled.length > 0 && (
        <div className="flex gap-2.5 rounded-[10px] border border-warning/35 bg-warning-soft px-4 py-3 text-sm text-fg">
          <CalendarClock className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div>
            Already scheduled:{" "}
            {scheduled.map((s) => `${s.newManagerName ?? "nobody"} from ${formatDate(s.effectiveFrom)}`).join("; ")}. Cancel it in Scheduled
            changes if this replaces it.
          </div>
        </div>
      )}

      <Field label="Reason" htmlFor="mgr-reason" hint="Shown in history and the audit log.">
        <Textarea id="mgr-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="For example: Moved to the commercial QS team" />
      </Field>

      {error && (
        <p role="alert" className="rounded-[6px] bg-danger-soft px-3 py-2.5 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="sticky bottom-0 -mx-4 flex flex-col-reverse gap-2 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6">
        <Button variant="secondary" type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" disabled={!canSave} onClick={submit}>
          {pending ? "Saving…" : future ? `Schedule for ${formatDate(date)}` : "Change now"}
        </Button>
      </div>
    </div>
  );
}
