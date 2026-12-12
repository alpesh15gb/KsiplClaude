/* eslint-disable */
/** spec Role.key for HR approvers when the loader gives no explicit user list. */
export const DEFAULT_HR_ROLE_KEY = "HR_ADMIN";
/** Flags that stop auto-approval. CLOCK_SKEW and LOW_ACCURACY are shown, never routed (Part B 1.6). */
export const APPROVAL_FLAGS = ["OUTSIDE_GEOFENCE", "MOCK_LOCATION"];
/** Routing for one accepted phone punch. */
export function planMobilePunchApproval(inp) {
    const reasons = [];
    if (!inp.insideGeofence || inp.flags.includes("OUTSIDE_GEOFENCE"))
        reasons.push("OUTSIDE_GEOFENCE");
    if (inp.flags.includes("MOCK_LOCATION"))
        reasons.push("MOCK_LOCATION");
    if (!reasons.length)
        return { mode: "AUTO_APPROVED", status: "AUTO_APPROVED", approvers: [], reasons: [] };
    const self = inp.employee.userId ?? null;
    const approvers = [];
    const mgr = inp.employee.reportingManagerUserId;
    if (mgr && mgr !== self)
        approvers.push({ kind: "REPORTING_MANAGER", userId: mgr });
    const hrIds = [...new Set((inp.employee.hrUserIds ?? []).filter((u) => u && u !== self))];
    approvers.push(hrIds.length ? { kind: "HR", userIds: hrIds }
        : { kind: "HR", roleKey: inp.employee.hrRoleKey || DEFAULT_HR_ROLE_KEY });
    return { mode: "PENDING", status: "PENDING", approvers, rule: inp.rule ?? "ANY_ONE", reasons };
}
/** Plain line for the employee after a pending punch. */
export function approvalMessage(plan) {
    if (plan.mode === "AUTO_APPROVED")
        return "";
    return plan.approvers.some((a) => a.kind === "REPORTING_MANAGER")
        ? "Sent to your manager and HR for approval." : "Sent to HR for approval.";
}
/** Initial state from a plan (AUTO_APPROVED is already final). */
export function initialApprovalState(plan, at) {
    return plan.mode === "AUTO_APPROVED"
        ? { mode: plan.mode, status: "AUTO_APPROVED", approvers: [], rule: "ANY_ONE", decisions: [], decidedAt: at ?? null }
        : { mode: plan.mode, status: "PENDING", approvers: plan.approvers, rule: plan.rule, decisions: [], decidedAt: null };
}
export const isApprovalFinal = (s) => s.status !== "PENDING";
/** Approver slots this user may act on. */
export function approverKindsOf(state, userId, roleKeys = []) {
    const kinds = [];
    for (const a of state.approvers) {
        const fits = a.kind === "REPORTING_MANAGER" ? a.userId === userId
            : a.userIds?.length ? a.userIds.includes(userId) : !!a.roleKey && roleKeys.includes(a.roleKey);
        if (fits && !kinds.includes(a.kind))
            kinds.push(a.kind);
    }
    return kinds;
}
/**
 * Apply one decision. Non-approvers and decisions on a final state are ignored; a user's second decision is
 * ignored (idempotent). ANY_ONE: first decision is final. BOTH: any reject is final; approve when every slot approved.
 */
export function decideMobilePunchApproval(state, d) {
    if (isApprovalFinal(state))
        return { state, outcome: "IGNORED_FINAL" };
    const kinds = approverKindsOf(state, d.userId, d.roleKeys);
    if (!kinds.length)
        return { state, outcome: "IGNORED_NOT_APPROVER" };
    if (state.decisions.some((x) => x.userId === d.userId))
        return { state, outcome: "IGNORED_REPEAT" };
    const rec = { userId: d.userId, kinds, action: d.action, at: d.at, ...(d.comment ? { comment: d.comment } : {}) };
    const decisions = [...state.decisions, rec];
    let status = "PENDING";
    if (d.action === "REJECT")
        status = "REJECTED";
    else if (state.rule === "ANY_ONE")
        status = "APPROVED";
    else {
        const approved = new Set(decisions.filter((x) => x.action === "APPROVE").flatMap((x) => x.kinds));
        if (state.approvers.every((a) => approved.has(a.kind)))
            status = "APPROVED";
    }
    return { state: { ...state, decisions, status, decidedAt: status === "PENDING" ? null : d.at }, outcome: "APPLIED" };
}
/** True only for AUTO_APPROVED / APPROVED (what the engine counts, engine/assemble.ts). */
export function countsForAttendance(state) {
    const s = typeof state === "string" ? state : state?.status;
    return s === "APPROVED" || s === "AUTO_APPROVED";
}
/** MobilePunchDetail + ApprovalRequest as the engine reads it (assemblePunches `mobile` map). */
export function toMobilePunchState(insideGeofence, state) {
    return { insideGeofence, approvalStatus: state?.status ?? null };
}
