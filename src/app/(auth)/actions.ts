"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { loginWithPassword, requestOtp, verifyOtp, revokeSession } from "@/lib/auth/service";
import { setSessionCookie, clearSessionCookie, getRequestMeta, SESSION_COOKIE } from "@/lib/auth/session";

export type AuthFormState = { error?: string; info?: string; devCode?: string; step?: "phone" | "code"; phone?: string } | undefined;

function safeNext(next: FormDataEntryValue | null): string {
  const v = typeof next === "string" ? next : "";
  return v.startsWith("/") && !v.startsWith("//") ? v : "/";
}

export async function loginAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const identifier = String(formData.get("identifier") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await loginWithPassword(identifier, password, await getRequestMeta());
  if (!result.ok) return { error: result.error };
  await setSessionCookie(result.token);
  redirect(safeNext(formData.get("next")));
}

export async function requestOtpAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const phone = String(formData.get("phone") ?? "");
  const step = String(formData.get("step") ?? "phone");
  if (step === "code") {
    const code = String(formData.get("code") ?? "");
    const result = await verifyOtp(phone, code, await getRequestMeta());
    if (!result.ok) return { error: result.error, step: "code", phone };
    await setSessionCookie(result.token);
    redirect(safeNext(formData.get("next")));
  }
  const r = await requestOtp(phone);
  if (!r.ok) return { error: r.error, step: "phone", phone };
  return {
    step: "code",
    phone,
    info: "If this number is registered, we've sent a 6-digit code. It's valid for 5 minutes.",
    devCode: r.devCode,
  };
}

export async function logoutAction() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeSession(token);
  await clearSessionCookie();
  redirect("/login");
}
