import { KeyRound, LogOut } from "lucide-react";
import { Card } from "@/components/ui/card";
import { logoutAction } from "@/app/(auth)/actions";
import { PasswordForm } from "./password-form";
import { forcedChangePasswordAction } from "../actions";

/**
 * Shown instead of the app (no navigation) while the account still has a
 * temporary password. On success the flag is cleared and they go home.
 */
export function ForcedPasswordScreen({ name, companyName }: { name: string; companyName: string }) {
  return (
    <main className="flex min-h-dvh items-start justify-center bg-app px-4 py-10 sm:items-center">
      <div className="w-full max-w-md">
        <p className="mb-4 text-center text-sm font-medium text-fg-muted">{companyName}</p>
        <Card className="p-5 sm:p-6">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <h1 className="mt-3 text-lg font-semibold">Set your own password</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Hi {name}, you signed in with a temporary password. Choose a new one to continue. Only you will know it.
          </p>
          <div className="mt-5">
            <PasswordForm action={forcedChangePasswordAction} submitLabel="Save and continue" />
          </div>
        </Card>
        <form action={logoutAction} className="mt-4 flex justify-center">
          <button type="submit" className="inline-flex min-h-11 items-center gap-2 text-sm text-fg-muted hover:text-fg">
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
