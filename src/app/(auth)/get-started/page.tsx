import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { needsFirstRunSetup, setupCodeConfigured } from "@/lib/services/first-run";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "Set up · HRMS" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!(await needsFirstRunSetup())) redirect("/login");
  return (
    <div className="flex min-h-dvh items-center justify-center bg-app p-4 sm:p-8">
      <div className="w-full max-w-[460px] rounded-[10px] border border-border bg-surface p-6 shadow-card sm:p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-[10px] bg-primary text-sm font-bold text-white">HR</span>
          <span className="text-lg font-semibold">HRMS</span>
        </div>
        <h2 className="text-[24px] leading-8 font-bold">Set up your company</h2>
        <p className="mt-1 text-sm text-fg-muted">
          This creates your company and the first administrator account. You can add branches, departments and people once
          you&apos;re in.
        </p>
        {setupCodeConfigured() ? (
          <SetupForm />
        ) : (
          <p role="alert" className="mt-6 rounded-[6px] bg-danger-soft px-3 py-2 text-sm text-danger">
            Setup is locked. Add a SETUP_TOKEN environment variable (8 or more characters) to this deployment, then reload.
          </p>
        )}
      </div>
    </div>
  );
}
