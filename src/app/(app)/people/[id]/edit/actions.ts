"use server";

import { revalidatePath } from "next/cache";
import { assertPermission } from "@/lib/auth/session";
import {
  runServiceAction,
  updatePersonal,
  updateContact,
  updateStatutory,
  addBankAccount,
  updateEmergencyContacts,
  updateEmploymentDetails,
  changeJob,
  activateEmployee,
  markOnNotice,
  exitEmployee,
} from "@/lib/services/employees";
import { recordEsiDecision, updateAttendanceSettings } from "@/lib/services/employee-attendance";
import type { AppContext } from "@/lib/auth/session";
import { saveEmployeeLogin, type EmployeeLoginInput } from "@/lib/services/access";
import { loginActionError } from "@/lib/services/login-action";
import type { ActionResult } from "@/lib/services/employee-schemas";

function refresh(id: string) {
  revalidatePath(`/people/${id}`);
  revalidatePath(`/people/${id}/edit`);
  revalidatePath("/people");
}

function act(id: unknown, fn: (ctx: AppContext, id: string) => Promise<unknown>, message: string) {
  return runServiceAction(async () => {
    const ctx = await assertPermission("employee.manage");
    const eid = String(id);
    await fn(ctx, eid);
    refresh(eid);
  }, message);
}

export async function updatePersonalAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updatePersonal(ctx, eid, input), "Personal details saved");
}
export async function updateContactAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updateContact(ctx, eid, input), "Contact details saved");
}
export async function updateStatutoryAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updateStatutory(ctx, eid, input), "Statutory details saved");
}
export async function addBankAccountAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => addBankAccount(ctx, eid, input), "New bank account saved. The old one is kept in history.");
}
export async function updateEmergencyAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updateEmergencyContacts(ctx, eid, input), "Emergency contacts saved");
}
export async function updateEmploymentAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updateEmploymentDetails(ctx, eid, input), "Employment details saved");
}
export async function changeJobAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => changeJob(ctx, eid, input), "Job change recorded");
}
export async function activateAction(id: string) {
  return act(id, (ctx, eid) => activateEmployee(ctx, eid), "Employee is now active");
}
export async function noticeAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => markOnNotice(ctx, eid, input), "Marked as on notice");
}
export async function exitAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => exitEmployee(ctx, eid, input), "Exit recorded");
}
export async function updateAttendanceAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => updateAttendanceSettings(ctx, eid, input), "Attendance settings saved");
}
export async function recordEsiDecisionAction(id: string, input: unknown) {
  return act(id, (ctx, eid) => recordEsiDecision(ctx, eid, input), "ESI decision recorded");
}

/** Login email, password and role, set from the employee master. Needs access.manage too. */
export async function saveLoginAction(id: string, input: EmployeeLoginInput): Promise<ActionResult<{ message: string }>> {
  try {
    const ctx = await assertPermission("employee.manage");
    const eid = String(id);
    const r = await saveEmployeeLogin(ctx, eid, input);
    refresh(eid);
    revalidatePath("/access");
    return { ok: true, data: { message: r.message }, message: r.message };
  } catch (e) {
    return loginActionError(e);
  }
}
