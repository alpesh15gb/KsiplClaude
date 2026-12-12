// Turns the tasks services' TaskError into the app's Result shape, so server
// actions and API routes report problems in plain words instead of crashing.
import "server-only";
import { fail, ok, type Result } from "@/lib/services/org-common";
import { TaskError } from "./tasks";

export async function run<T>(fn: () => Promise<T>, message?: string): Promise<Result<T>> {
  try {
    return ok(await fn(), message);
  } catch (e) {
    if (e instanceof TaskError) {
      const status = ([400, 403, 404, 409] as const).includes(e.status as 400) ? (e.status as 400 | 403 | 404 | 409) : 400;
      return fail(status, e.message, e.field ? { [e.field]: [e.message] } : undefined);
    }
    if (e instanceof Error && e.message === "forbidden") return fail(403, "You don't have access to this.");
    throw e;
  }
}

export { TaskError };
