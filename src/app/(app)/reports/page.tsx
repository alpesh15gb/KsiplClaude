// Reports hub (ui-guide §7.12): every report this person can open, grouped by area.
import Link from "next/link";
import { CalendarCheck, ChevronRight, HardHat, IndianRupee, ListChecks, Lock, Plane, Users, type LucideIcon } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { availableReports } from "@/lib/services/reports";
import type { ReportDef } from "@/lib/services/reports/types";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";

export const metadata = { title: "Reports" };

const ICONS: Record<ReportDef["icon"], LucideIcon> = {
  users: Users,
  "calendar-check": CalendarCheck,
  plane: Plane,
  "indian-rupee": IndianRupee,
  "hard-hat": HardHat,
  "list-checks": ListChecks,
};

const AREAS: ReportDef["area"][] = ["People", "Attendance", "Leave", "Payroll", "Sites", "Tasks"];

export default async function ReportsPage() {
  const ctx = await requireRoute("/reports");
  const { access, reports, locked } = availableReports(ctx);

  const scope =
    access.scope === "all"
      ? "Reports cover the whole company. Pick one, set the period and filters, then download it as Excel or CSV."
      : "Reports cover your team only. Pick one, set the period and filters, then download it as Excel or CSV.";

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Reports" description={scope} />
      {reports.length === 0 && locked.length === 0 ? (
        <Card>
          <EmptyState icon={Lock} title="There are no reports for your login yet. Ask HR Admin if you need one." />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {AREAS.map((area) => {
            const open = reports.filter((r) => r.area === area);
            const closed = locked.filter((l) => l.def.area === area);
            if (open.length + closed.length === 0) return null;
            return (
              <section key={area} aria-labelledby={`area-${area}`}>
                <h2 id={`area-${area}`} className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                  {area}
                </h2>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {open.map((r) => {
                    const Icon = ICONS[r.icon];
                    return (
                      <Link
                        key={r.key}
                        href={`/reports/${r.key}`}
                        className="group flex items-start gap-3 rounded-[10px] border border-border bg-surface shadow-card p-4 transition-colors hover:border-primary/50 hover:bg-subtle focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                      >
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary">
                          <Icon className="size-5" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{r.title}</span>
                          <span className="mt-0.5 block text-sm text-fg-muted">{r.description}</span>
                          {r.needsPayroll && access.payroll === "totals" && <span className="mt-1 block text-xs text-fg-muted">You see company totals only.</span>}
                        </span>
                        <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted group-hover:text-primary" aria-hidden />
                      </Link>
                    );
                  })}
                  {closed.map(({ def, reason }) => {
                    const Icon = ICONS[def.icon];
                    return (
                      <div key={def.key} className="flex items-start gap-3 rounded-[10px] border border-dashed border-border p-4" aria-disabled="true">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-subtle text-muted">
                          <Icon className="size-5" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 font-semibold text-fg-muted">
                            {def.title} <Lock className="size-3.5" aria-label="Locked" />
                          </span>
                          <span className="mt-0.5 block text-sm text-fg-muted">{reason}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
