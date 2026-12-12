"use client";
// One export on the Reports page: what it holds, month, optional branch / department, Download.
import * as React from "react";
import { CalendarDays, Clock, Download, FileSpreadsheet, ScanFace, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label, Select } from "@/components/ui/input";
import { fmtMonth } from "@/components/attendance/status";
import { cn } from "@/lib/utils";

export type ReportKind = "muster" | "summary" | "daily" | "late" | "punches";
type Opt = { id: string; name: string };

const ICONS = { muster: CalendarDays, summary: FileSpreadsheet, daily: Users, late: Clock, punches: ScanFace } as const;

export function ReportCard({
  kind, title, description, columns, months, defaultMonth, lockedMonths, branches, departments, filters = true,
}: {
  kind: ReportKind;
  title: string;
  description: string;
  columns: string;
  months: string[];
  defaultMonth: string;
  /** For the payroll summary: only locked months have numbers. */
  lockedMonths?: string[];
  branches: Opt[];
  departments: Opt[];
  filters?: boolean;
}) {
  const uid = React.useId();
  const [month, setMonth] = React.useState(defaultMonth);
  const [branch, setBranch] = React.useState("");
  const [dept, setDept] = React.useState("");
  const Icon = ICONS[kind];
  const needsLock = !!lockedMonths;
  const unavailable = needsLock && !lockedMonths!.includes(month);
  const qs = new URLSearchParams({ kind, month });
  if (filters && branch) qs.set("branch", branch);
  if (filters && dept) qs.set("dept", dept);
  const href = `/attendance/export?${qs.toString()}`;

  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] leading-6 font-semibold">{title}</h2>
          <p className="text-[13px] text-fg-muted">{description}</p>
        </div>
      </div>
      <p className="mt-3 rounded-[8px] bg-subtle px-3 py-2 text-xs text-fg-muted">{columns}</p>

      <div className={cn("mt-4 grid gap-3", filters && "sm:grid-cols-3")}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-m`}>Month</Label>
          <Select id={`${uid}-m`} value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {fmtMonth(m)}{needsLock ? (lockedMonths!.includes(m) ? " · locked" : " · not locked") : ""}
              </option>
            ))}
          </Select>
        </div>
        {filters ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-b`}>Branch</Label>
              <Select id={`${uid}-b`} value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="">All branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-d`}>Department</Label>
              <Select id={`${uid}-d`} value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
          </>
        ) : null}
      </div>

      <div className="mt-auto flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className={cn("text-xs", unavailable ? "text-warning" : "text-fg-muted")}>
          {unavailable ? `${fmtMonth(month)} isn't locked yet. Lock it on Month close first.` : "CSV, opens in Excel or Google Sheets."}
        </p>
        {unavailable ? (
          <Button variant="secondary" disabled className="sm:w-auto">
            <Download aria-hidden /> Download
          </Button>
        ) : (
          <Button asChild variant="secondary" className="sm:w-auto">
            <a href={href} download>
              <Download aria-hidden /> Download
            </a>
          </Button>
        )}
      </div>
    </Card>
  );
}
