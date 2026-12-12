import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · HRMS" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getContext()) redirect("/");
  const { next } = await searchParams;
  return (
    <div className="flex min-h-dvh flex-col bg-app lg:flex-row">
      <div className="hidden flex-1 flex-col justify-between bg-primary p-12 text-white lg:flex dark:text-[#0b1a1b]">
        <div className="text-lg font-semibold">HRMS</div>
        <div>
          <h1 className="text-3xl leading-tight font-bold">Attendance, work, leave and payroll, in one place.</h1>
          <p className="mt-3 max-w-md text-white/80 dark:text-[#0b1a1b]/80">
            Built for Indian businesses. Biometric attendance from eBioServer, PF, ESI and PT ready.
          </p>
        </div>
        <div className="text-sm text-white/70 dark:text-[#0b1a1b]/70">Asia/Kolkata · ₹ INR</div>
      </div>
      <div className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="flex size-12 items-center justify-center rounded-[12px] bg-primary text-lg font-bold text-white dark:text-[#0b1a1b]">HR</div>
          </div>
          <h2 className="text-[22px] leading-7 font-semibold">Sign in</h2>
          <p className="mt-1 text-sm text-fg-muted">Use your work email or mobile number.</p>
          <LoginForm next={next} />
        </div>
      </div>
    </div>
  );
}
