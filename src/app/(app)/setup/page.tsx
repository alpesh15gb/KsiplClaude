import Link from "next/link";
import { ArrowRight, CheckCircle2, Circle, Clock3, PartyPopper } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getSetupChecklist, type SetupStep } from "@/lib/services/org";
import { PageHeader } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const metadata = { title: "Setup checklist" };

const ELSEWHERE = [
  { href: "/attendance", label: "Shifts and week-offs", note: "Attendance" },
  { href: "/leave", label: "Holiday calendars and leave policy", note: "Leave" },
  { href: "/payroll", label: "Pay components and salary templates", note: "Payroll" },
  { href: "/hierarchy", label: "Approval chains", note: "Hierarchy" },
  { href: "/assets", label: "Asset categories", note: "Assets" },
];

export default async function SetupPage() {
  const ctx = await requirePermission("org.manage");
  const { steps, done, total } = await getSetupChecklist(ctx);
  const pct = Math.round((done / total) * 100);
  const next = steps.find((s) => s.state === "pending");

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <PageHeader title="Setup checklist" description="Everything attendance and your first payroll need. Steps tick themselves off as you go." />

      <Card>
        <CardBody className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="tnum text-[28px] leading-[34px] font-bold">{done}</span>
              <span className="text-sm text-fg-muted">of {total} steps done</span>
            </div>
            <div
              className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-subtle"
              role="progressbar"
              aria-valuenow={done}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-label="Setup progress"
            >
              <div className={cn("h-full rounded-full", pct === 100 ? "bg-success" : "bg-primary")} style={{ width: `${pct}%` }} />
            </div>
          </div>
          {next ? (
            <div className="flex flex-col gap-2 sm:items-end">
              <span className="text-xs text-fg-muted">Next up</span>
              <Button asChild className="w-full sm:w-auto">
                <Link href={next.href}>
                  {next.title} <ArrowRight />
                </Link>
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-success">
              <PartyPopper className="size-5" aria-hidden /> Core setup is complete. Connect devices when you&apos;re ready.
            </p>
          )}
        </CardBody>
      </Card>

      <Card>
        <ol className="divide-y divide-border">
          {steps.map((s, i) => (
            <StepRow key={s.key} step={s} index={i + 1} isNext={s.key === next?.key} />
          ))}
        </ol>
      </Card>

      <Card>
        <CardHeader title="Also set up in other modules" description="These open in their own module. Ready defaults are already in place." />
        <CardBody className="pt-2">
          <ul className="grid gap-1 sm:grid-cols-2">
            {ELSEWHERE.map((e) => (
              <li key={e.href}>
                <Link href={e.href} className="flex min-h-11 items-center gap-3 rounded-[8px] px-2 hover:bg-subtle">
                  <span className="min-w-0 flex-1 text-sm">{e.label}</span>
                  <span className="text-xs text-fg-muted">{e.note}</span>
                  <ArrowRight className="size-4 text-fg-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

function StepRow({ step: s, index, isNext }: { step: SetupStep; index: number; isNext: boolean }) {
  const Icon = s.state === "done" ? CheckCircle2 : s.state === "later" ? Clock3 : Circle;
  return (
    <li className={cn("flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center", isNext && "bg-primary-soft/50")}>
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon
          className={cn("mt-0.5 size-6 shrink-0", s.state === "done" ? "text-success" : s.state === "later" ? "text-muted" : "text-warning")}
          aria-hidden
          strokeWidth={s.state === "done" ? 2.25 : 1.75}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-medium">
              <span className="sr-only">Step {index}: </span>
              {s.title}
            </h2>
            {s.state === "done" ? (
              <StatusPill tone="success">Done</StatusPill>
            ) : s.state === "later" ? (
              <StatusPill tone="neutral">Later</StatusPill>
            ) : (
              <StatusPill tone="warning">Pending</StatusPill>
            )}
          </div>
          <p className="mt-0.5 text-sm text-fg-muted">{s.why}</p>
          <p className={cn("mt-1 text-sm font-medium", s.state === "done" ? "text-fg" : "text-warning")}>{s.status}</p>
          {s.hint && <p className="mt-0.5 text-xs text-fg-muted">{s.hint}</p>}
        </div>
      </div>
      <Button asChild variant={isNext ? "primary" : s.state === "done" ? "ghost" : "secondary"} size="sm" className="self-start sm:self-center">
        <Link href={s.href}>
          {s.action}
          <span className="sr-only">: {s.title}</span>
        </Link>
      </Button>
    </li>
  );
}
