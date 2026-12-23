"use client";
// The Reports page: pick the dates and who once (day, week or month; branch, department, one person),
// then download any report as Excel or CSV, or open it ready to print or save as PDF.
import * as React from "react";
import {
  AlarmClock, CalendarDays, CalendarRange, Clock, Download, FileSpreadsheet, Fingerprint, MapPin, Printer, ScanFace, Timer, UserRoundX, Users, Image as ImageIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { fmtMonth } from "@/components/attendance/status";
import { resolvePeriod } from "@/shared/attendance-report";
import { cn } from "@/lib/utils";

type Opt = { id: string; name: string };
type Period = "day" | "week" | "month";
type Kind = "daily" | "weekly" | "muster" | "photo" | "late" | "absent" | "missed" | "overtime" | "sites" | "summary" | "punches";

type Report = {
  kind: Kind;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Always this period, whatever is picked above. */
  fixed?: "week" | "month";
  formats: ("xlsx" | "csv" | "print")[];
  hrOnly?: boolean;
  /** Payroll summary: only months that were locked. */
  needsLock?: boolean;
};

const GROUPS: { title: string; hint: string; reports: Report[] }[] = [
  {
    title: "Attendance registers",
    hint: "Day by day for the dates you picked.",
    reports: [
      { kind: "daily", title: "Daily attendance", icon: Users, formats: ["xlsx", "csv", "print"], description: "Each person's status, shift, first in, last out, hours, late or early, overtime, and whether the punch came from a machine or a phone." },
      { kind: "weekly", title: "Weekly sheet", icon: CalendarRange, fixed: "week", formats: ["xlsx", "csv", "print"], description: "Monday to Sunday in one row per person: the status and hours for each day, with the week's totals." },
      { kind: "muster", title: "Monthly muster", icon: CalendarDays, fixed: "month", formats: ["xlsx", "csv", "print"], description: "The month on one page: a coloured box per day (P, A, HD, leave, week off), totals and payable days, with signature lines." },
      { kind: "photo", title: "Monthly photo sheet", icon: ImageIcon, fixed: "month", formats: ["print"], description: "One A4 page per person with their photo, details, a calendar of the month with in and out times, totals and signature boxes." },
    ],
  },
  {
    title: "Problems to check",
    hint: "Only the days with something to look at, and a summary per person.",
    reports: [
      { kind: "late", title: "Late coming and early going", icon: AlarmClock, formats: ["xlsx", "csv", "print"], description: "Every late arrival and early exit, by how many minutes, and who is late most often." },
      { kind: "absent", title: "Absent days", icon: UserRoundX, formats: ["xlsx", "csv", "print"], description: "Every absent day, with each person's count, longest run in a row and the dates." },
      { kind: "missed", title: "Missed punches", icon: Fingerprint, formats: ["xlsx", "csv", "print"], description: "Days with an in or an out missing, and whether a fix request has sorted them out yet." },
      { kind: "overtime", title: "Overtime", icon: Timer, formats: ["xlsx", "csv", "print"], description: "Overtime by day and by person, split into working days and off days, with what was approved." },
    ],
  },
  {
    title: "Sites",
    hint: "Head counts per branch or project site.",
    reports: [
      { kind: "sites", title: "Site summary", icon: MapPin, formats: ["xlsx", "csv", "print"], description: "For each site: people, present, half day, absent, missed punch, leave, late and present %. A week or month adds a day-by-day sheet." },
    ],
  },
  {
    title: "Payroll and raw data",
    hint: "For HR and payroll.",
    reports: [
      { kind: "summary", title: "Payroll summary", icon: FileSpreadsheet, fixed: "month", needsLock: true, hrOnly: true, formats: ["xlsx", "csv", "print"], description: "The locked numbers payroll uses: payable days, LOP, late-mark cuts, overtime and comp-off." },
      { kind: "punches", title: "Raw punches", icon: ScanFace, hrOnly: true, formats: ["xlsx", "csv"], description: "Every punch from machines and phones as it arrived, including ones not linked to anyone." },
    ],
  },
];

const FORMAT_LABEL = { xlsx: "Excel", csv: "CSV", print: "Print or PDF" } as const;

export function ReportBuilder({
  today, months, branches, departments, hr, lockedMonths,
}: {
  today: string;
  months: string[];
  branches: Opt[];
  departments: Opt[];
  /** HR and payroll see the payroll and raw data reports. */
  hr: boolean;
  lockedMonths: string[];
}) {
  const uid = React.useId();
  const [period, setPeriod] = React.useState<Period>("day");
  const [day, setDay] = React.useState(today);
  const [month, setMonth] = React.useState(today.slice(0, 7));
  const [branch, setBranch] = React.useState("");
  const [dept, setDept] = React.useState("");
  const [emp, setEmp] = React.useState("");

  const effective = (r: Report): Period => r.fixed ?? period;
  const dateFor = (p: Period) => (p === "month" ? (period === "month" ? month : day.slice(0, 7)) : period === "month" ? `${month}-01` : day);
  const labelFor = (r: Report) => {
    const p = effective(r);
    const res = resolvePeriod({ period: p, date: dateFor(p) }, today);
    return res.ok ? res.value.label : "";
  };
  const href = (r: Report, format: "xlsx" | "csv" | "print") => {
    const p = effective(r);
    const qs = new URLSearchParams({ kind: r.kind, period: p, date: dateFor(p) });
    if (branch) qs.set("branch", branch);
    if (dept) qs.set("dept", dept);
    if (emp.trim()) qs.set("emp", emp.trim());
    if (format !== "print") qs.set("format", format);
    return `${format === "print" ? "/attendance/print" : "/attendance/export"}?${qs.toString()}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-4">
        <div className="grid gap-4 lg:grid-cols-[auto_1fr]">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Dates</span>
            <Segmented
              label="Dates"
              value={period}
              items={(["day", "week", "month"] as const).map((p) => ({ key: p, label: p === "day" ? "Day" : p === "week" ? "Week" : "Month", onSelect: () => setPeriod(p) }))}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-d`}>{period === "month" ? "Month" : period === "week" ? "Any day in the week" : "Day"}</Label>
              {period === "month" ? (
                <Select id={`${uid}-d`} value={month} onChange={(e) => setMonth(e.target.value)}>
                  {months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}
                </Select>
              ) : (
                <Input id={`${uid}-d`} type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-b`}>Branch or site</Label>
              <Select id={`${uid}-b`} value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="">All branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-dp`}>Department</Label>
              <Select id={`${uid}-dp`} value={dept} onChange={(e) => setDept(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-e`}>One person (optional)</Label>
              <Input id={`${uid}-e`} value={emp} onChange={(e) => setEmp(e.target.value)} placeholder="Employee code" maxLength={40} />
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-fg-muted">
          {hr ? "These choices apply to every report below." : "These choices apply to every report below. You see the people in your team."} Print or PDF opens a clean A4 page; pick Save as PDF in the print window.
        </p>
      </Card>

      {GROUPS.map((g) => {
        const list = g.reports.filter((r) => hr || !r.hrOnly);
        if (!list.length) return null;
        return (
          <section key={g.title}>
            <div className="mb-3">
              <h2 className="text-[16px] font-semibold">{g.title}</h2>
              <p className="text-sm text-fg-muted">{g.hint}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {list.map((r) => {
                const Icon = r.icon;
                const m = dateFor("month");
                const blocked = r.needsLock && !lockedMonths.includes(m);
                const changed = r.fixed && r.fixed !== period;
                return (
                  <Card key={r.kind} className="flex flex-col p-4">
                    <div className="flex items-start gap-3">
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary">
                        <Icon className="size-5" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-[15px] leading-6 font-semibold">{r.title}</h3>
                        <p className="text-[13px] text-fg-muted">{r.description}</p>
                      </div>
                    </div>
                    <div className="mt-auto flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className={cn("flex items-center gap-1.5 text-xs", blocked ? "text-warning" : "text-fg-muted")}>
                        <Clock className="size-3.5 shrink-0" aria-hidden />
                        {blocked
                          ? `${fmtMonth(m)} isn't locked yet. Lock it on Month close first.`
                          : `${labelFor(r)}${changed ? (r.fixed === "month" ? " (always a whole month)" : " (always Monday to Sunday)") : ""}`}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {r.formats.map((f) =>
                          blocked ? (
                            <Button key={f} size="sm" variant="secondary" disabled>
                              {f === "print" ? <Printer aria-hidden /> : <Download aria-hidden />} {FORMAT_LABEL[f]}
                            </Button>
                          ) : (
                            <Button key={f} size="sm" variant={f === r.formats[0] ? "primary" : "secondary"} asChild>
                              {f === "print" ? (
                                <a href={href(r, f)} target="_blank" rel="noopener"><Printer aria-hidden /> {FORMAT_LABEL[f]}</a>
                              ) : (
                                <a href={href(r, f)} download><Download aria-hidden /> {FORMAT_LABEL[f]}</a>
                              )}
                            </Button>
                          ),
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
