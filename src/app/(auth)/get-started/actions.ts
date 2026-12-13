"use server";

import { redirect } from "next/navigation";
import { completeFirstRunSetup } from "@/lib/services/first-run";
import { setSessionCookie, getRequestMeta } from "@/lib/auth/session";

export type SetupState = { error?: string } | undefined;

export async function firstRunSetupAction(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const get = (k: string) => String(formData.get(k) ?? "");
  const result = await completeFirstRunSetup(
    {
      setupCode: get("setupCode"),
      companyName: get("companyName"),
      name: get("name"),
      email: get("email"),
      password: get("password"),
      confirm: get("confirm"),
    },
    await getRequestMeta(),
  );
  if (!result.ok) return { error: result.error };
  await setSessionCookie(result.token);
  redirect("/");
}
