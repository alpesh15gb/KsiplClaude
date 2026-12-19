// Turns a login error into the form result the employee master shows.
import "server-only";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/session";
import { AccessError } from "./access";
import type { ActionResult } from "./employee-schemas";

export function loginActionError(e: unknown): ActionResult<never> {
  if (e instanceof AccessError) return { ok: false, error: e.message, fieldErrors: e.field ? { [e.field]: e.message } : undefined };
  if (e instanceof AuthError) return { ok: false, error: e.message };
  if (e instanceof ZodError) return { ok: false, error: "Some login details are missing or not valid. Check the form and try again." };
  console.error("[employee login]", e);
  return { ok: false, error: "Couldn't save the login. Try again in a moment." };
}
