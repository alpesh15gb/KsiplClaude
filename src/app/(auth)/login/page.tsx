import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarCheck, Fingerprint, IndianRupee, ShieldCheck } from "lucide-react";
import { getContext } from "@/lib/auth/session";
import { needsFirstRunSetup } from "@/lib/services/first-run";
import { otpSignInAvailable } from "@/lib/services/messaging";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const POINTS = [
  { icon: Fingerprint, text: "Biometric and phone punches, worked out into attendance for you" },
  { icon: CalendarCheck, text: "Leave, timesheets and approvals in one inbox" },
  { icon: IndianRupee, text: "Payroll with PF, ESI, PT and TDS built in" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getContext()) redirect("/");
  // A brand-new installation has no company yet: send the first visitor to setup.
  if (await needsFirstRunSetup()) redirect("/get-started");
  const { next } = await searchParams;
  // The OTP button only shows once a company has an SMS provider (or in local testing).
  const otp = (process.env.OTP_DEV_ECHO === "true" && process.env.NODE_ENV !== "production") || (await otpSignInAvailable().catch(() => false));
  return (
    <div className="flex min-h-dvh bg-app">
      {/* Brand panel (large screens) */}
      <div className="relative hidden w-[46%] max-w-[640px] flex-col justify-between overflow-hidden bg-navy p-12 text-white lg:flex">
        <div aria-hidden className="absolute -top-24 -right-24 size-72 rounded-full border-[40px] border-white/5" />
        <div aria-hidden className="absolute -bottom-40 -left-24 size-96 rounded-full bg-white/[0.03]" />
        <div className="relative flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-[10px] bg-primary text-sm font-bold">PN</span>
          <span className="text-lg font-semibold">PeopleNexa</span>
        </div>
        <div className="relative">
          <h1 className="max-w-md text-[34px] leading-[42px] font-bold">Your people, their time and their pay, in one place.</h1>
          <ul className="mt-8 flex flex-col gap-4">
            {POINTS.map((p) => (
              <li key={p.text} className="flex items-center gap-3 text-[15px] text-white/85">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-primary">
                  <p.icon className="size-[18px]" aria-hidden />
                </span>
                {p.text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative flex items-center gap-2 text-sm text-white/60">
          <ShieldCheck className="size-4" aria-hidden /> Made for Indian businesses · Asia/Kolkata · ₹ INR
        </p>
      </div>

      {/* Form */}
      <div className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-[420px] rounded-[10px] border border-border bg-surface p-6 shadow-card sm:p-8">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span className="flex size-10 items-center justify-center rounded-[10px] bg-primary text-sm font-bold text-white">PN</span>
            <span className="text-lg font-semibold">PeopleNexa</span>
          </div>
          <h2 className="text-[24px] leading-8 font-bold">Sign in</h2>
          <p className="mt-1 text-sm text-fg-muted">Use your work email or mobile number.</p>
          <LoginForm next={next} otp={otp} />
        </div>
      </div>
    </div>
  );
}
