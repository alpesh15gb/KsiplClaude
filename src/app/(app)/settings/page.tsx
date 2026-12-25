import Link from "next/link";
import { forbidden } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { settingsFor } from "@/lib/nav";
import { getSetupChecklist } from "@/lib/services/org";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/charts";
import { NavIcon } from "@/components/layout/icons";

export const metadata = { title: "Settings" };

// What each settings screen is for, in one line, and which section it sits in.
const ABOUT: Record<string, { section: string; note: string }> = {
  "/setup": { section: "Getting started", note: "The steps attendance and your first payroll need" },
  "/organization": { section: "Company", note: "Legal name, PAN, PF and ESI numbers, logo" },
  "/organization/branches": { section: "Company", note: "Offices and project sites, with their locations" },
  "/organization/departments": { section: "Company", note: "Departments and who heads them" },
  "/organization/designations": { section: "Company", note: "Job titles and grades" },
  "/master-data": { section: "Company", note: "Lists used on forms: banks, documents, reasons" },
  "/hierarchy": { section: "People & access", note: "Who reports to whom and who approves what" },
  "/access": { section: "People & access", note: "Roles, permissions and who holds them" },
  "/messaging": { section: "People & access", note: "SMS sign-in codes, WhatsApp and phone alerts" },
  "/devices": { section: "Time & leave", note: "Biometric devices, mobile punching and geofences" },
  "/leave/settings": { section: "Time & leave", note: "Leave types, policies, carry-forward and encashment" },
  "/organization/payroll": { section: "Payroll", note: "Pay components, statutory rules and pay dates" },
};
const ORDER = ["Getting started", "Company", "People & access", "Time & leave", "Payroll", "Other"];

export default async function SettingsPage() {
  const ctx = await requireContext();
  const items = settingsFor(ctx.roles);
  if (items.length === 0) forbidden();

  const checklist = can(ctx.roles, "org.manage") ? await getSetupChecklist(ctx).catch(() => null) : null;
  const sections = ORDER.map((name) => ({
    name,
    items: items.filter((i) => (ABOUT[i.href]?.section ?? "Other") === name),
  })).filter((s) => s.items.length > 0);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Settings" description="Everything about how your company is set up, in one place." />

      {checklist && checklist.done < checklist.total && (
        <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center lg:p-5">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">
              Setup is {Math.round((checklist.done / checklist.total) * 100)}% done
            </div>
            <div className="mt-0.5 text-xs text-fg-muted">
              {checklist.done} of {checklist.total} steps finished. Steps tick themselves off as you go.
            </div>
            <ProgressBar className="mt-3" value={checklist.done} max={checklist.total} label="Setup progress" />
          </div>
          <Link href="/setup" className="text-sm font-medium text-primary hover:underline">
            Open the checklist
          </Link>
        </Card>
      )}

      {sections.map((s) => (
        <section key={s.name} aria-labelledby={`s-${s.name}`}>
          <h2 id={`s-${s.name}`} className="mb-2 text-[11px] font-semibold tracking-wider text-fg-muted uppercase">
            {s.name}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {s.items.map((i) => (
              <Link
                key={i.href}
                href={i.href}
                className="group flex items-center gap-3 rounded-[10px] border border-border bg-surface p-4 shadow-card transition-colors hover:border-primary/50"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <NavIcon name={i.icon} className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{i.label}</span>
                  {ABOUT[i.href] && <span className="block truncate text-xs text-fg-muted">{ABOUT[i.href].note}</span>}
                </span>
                <ChevronRight className="size-4 text-muted group-hover:text-primary" aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
