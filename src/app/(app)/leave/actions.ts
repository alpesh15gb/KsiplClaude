"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac";
import type { Result } from "@/lib/services/org-common";
import { decideApproval } from "@/lib/services/approvals";
import { applyLeave, cancelLeave, hrDecide, previewLeave, withdrawLeave, type ApplyInput } from "@/lib/services/leave/requests";
import {
  addHoliday, copyForward, createCalendarFromTemplate, createCalendarsForAllStatesInUse, deleteHoliday, pickOptionalHoliday,
  publishCalendar, setCalendarBranches, unpickOptionalHoliday, updateCalendar, updateHoliday,
} from "@/lib/services/leave/holidays";
import { adjustBalance, claimCompOff, closeYearEnd, expireCompOffs, prepareYearEnd, updatePolicyItem, saveLeaveSettings } from "@/lib/services/leave/admin";

async function run<T>(perm: Permission | Permission[] | undefined, fn: (ctx: AppContext) => Promise<Result<T>>, revalidate = true): Promise<Result<T>> {
  try {
    const ctx = await assertPermission(perm);
    const res = await fn(ctx);
    if (res.ok && revalidate) {
      revalidatePath("/leave", "layout");
      revalidatePath("/approvals");
    }
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    if (e instanceof Error && e.message.startsWith("Not enough comp-off")) return { ok: false, status: 409, error: e.message };
    console.error("leave action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

const ANY: Permission[] = ["leave.self", "leave.team", "leave.all", "leave.manage"];

export async function previewLeaveAction(input: ApplyInput) {
  return run(ANY, (ctx) => previewLeave(ctx, input), false);
}
export async function applyLeaveAction(input: ApplyInput) {
  return run(ANY, (ctx) => applyLeave(ctx, input));
}
export async function withdrawLeaveAction(id: string, reason?: string) {
  return run(ANY, (ctx) => withdrawLeave(ctx, id, reason));
}
export async function cancelLeaveAction(id: string, input: { dates?: string[]; reason?: string }) {
  return run(ANY, (ctx) => cancelLeave(ctx, id, input));
}
/** Approver decision through core approvals (keeps the inbox, steps and audit in one place). */
export async function decideLeaveAction(input: { approvalId: string; decision: "APPROVE" | "REJECT"; comment?: string }) {
  return run(undefined, (ctx) => decideApproval(ctx, { requestId: input.approvalId, decision: input.decision, comment: input.comment }));
}
export async function decideManyAction(approvalIds: string[]) {
  return run(undefined, async (ctx) => {
    let done = 0;
    const failed: string[] = [];
    for (const id of approvalIds.slice(0, 50)) {
      const r = await decideApproval(ctx, { requestId: id, decision: "APPROVE" });
      if (r.ok) done++;
      else failed.push(r.error);
    }
    return { ok: true as const, data: { done, failed }, message: failed.length ? `${done} approved. ${failed.length} couldn't be approved: ${failed[0]}` : `${done} approved.` };
  });
}
export async function hrDecideAction(id: string, input: { decision: "APPROVE" | "REJECT"; comment?: string }) {
  return run("leave.manage", (ctx) => hrDecide(ctx, id, input));
}
export async function pickHolidayAction(holidayId: string) {
  return run(ANY, (ctx) => pickOptionalHoliday(ctx, { holidayId }));
}
export async function unpickHolidayAction(holidayId: string) {
  return run(ANY, (ctx) => unpickOptionalHoliday(ctx, { holidayId }));
}
export async function claimCompOffAction(input: { workedDate: string; portion: "FULL" | "HALF"; note?: string }) {
  return run(ANY, (ctx) => claimCompOff(ctx, input));
}

// ─── HR ─────────────────────────────────────────────────────────────────────
export async function createCalendarAction(input: { stateCode: string; year: number }) {
  return run("leave.manage", (ctx) => createCalendarFromTemplate(ctx, input));
}
export async function createAllCalendarsAction(year: number) {
  return run("leave.manage", (ctx) => createCalendarsForAllStatesInUse(ctx, { year }));
}
export async function copyForwardAction(calendarId: string, toYear: number) {
  return run("leave.manage", (ctx) => copyForward(ctx, { calendarId, toYear }));
}
export async function publishCalendarAction(calendarId: string) {
  return run("leave.manage", (ctx) => publishCalendar(ctx, { calendarId }));
}
export async function addHolidayAction(input: Parameters<typeof addHoliday>[1]) {
  return run("leave.manage", (ctx) => addHoliday(ctx, input));
}
export async function updateHolidayAction(input: Parameters<typeof updateHoliday>[1]) {
  return run("leave.manage", (ctx) => updateHoliday(ctx, input));
}
export async function deleteHolidayAction(holidayId: string) {
  return run("leave.manage", (ctx) => deleteHoliday(ctx, { holidayId }));
}
export async function adjustBalanceAction(input: Parameters<typeof adjustBalance>[1]) {
  return run("leave.manage", (ctx) => adjustBalance(ctx, input));
}
export async function updatePolicyItemAction(input: Parameters<typeof updatePolicyItem>[1]) {
  return run("leave.manage", (ctx) => updatePolicyItem(ctx, input));
}
export async function saveLeaveSettingsAction(input: Parameters<typeof saveLeaveSettings>[1]) {
  return run("leave.manage", (ctx) => saveLeaveSettings(ctx, input));
}
export async function setCalendarBranchesAction(calendarId: string, branchIds: string[]) {
  return run("leave.manage", (ctx) => setCalendarBranches(ctx, { calendarId, branchIds }));
}
export async function updateCalendarAction(input: { calendarId: string; name?: string; optionalQuota?: number }) {
  return run("leave.manage", (ctx) => updateCalendar(ctx, input));
}
export async function prepareYearEndAction(year: number) {
  return run("leave.manage", (ctx) => prepareYearEnd(ctx, { year }));
}
export async function closeYearEndAction(runId: string, force?: boolean) {
  return run("leave.manage", (ctx) => closeYearEnd(ctx, { runId, force }));
}
export async function expireCompOffsAction() {
  return run("leave.manage", async (ctx) => {
    const n = await expireCompOffs(ctx.tenant.id);
    return { ok: true as const, data: { expired: n }, message: n ? `${n} comp-off credits expired.` : "No comp-off credits were due to expire." };
  });
}
