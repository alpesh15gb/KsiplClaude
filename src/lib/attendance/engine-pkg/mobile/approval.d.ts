/* eslint-disable */
import type { IntakeFlag } from "../types.js";
import type { ApprovalStatus, MobilePunchState } from "../engine/assemble.js";
/** spec Role.key for HR approvers when the loader gives no explicit user list. */
export declare const DEFAULT_HR_ROLE_KEY = "HR_ADMIN";
/** ANY_ONE: the first approver to decide settles it. BOTH: manager and HR must both approve; one reject ends it. */
export type MobileApprovalRule = "ANY_ONE" | "BOTH";
export type MobileApprovalMode = "AUTO_APPROVED" | "PENDING";
/** States written to ApprovalRequest; names match engine/assemble.ts ApprovalStatus. */
export type MobileApprovalStatus = Extract<ApprovalStatus, "AUTO_APPROVED" | "PENDING" | "APPROVED" | "REJECTED">;
export type MobileApprover = {
    kind: "REPORTING_MANAGER";
    userId: string;
} | {
    kind: "HR";
    userIds?: string[];
    roleKey?: string;
};
/** Flags that stop auto-approval. CLOCK_SKEW and LOW_ACCURACY are shown, never routed (Part B 1.6). */
export declare const APPROVAL_FLAGS: readonly IntakeFlag[];
export interface ApproverDirectory {
    /** User of the employee's reporting manager (null at the top of the tree). */
    reportingManagerUserId: string | null;
    /** Explicit HR approvers; when absent or empty, hrRoleKey (default HR_ADMIN) is used. */
    hrUserIds?: string[];
    hrRoleKey?: string;
    /** The punching employee's own user, removed from every approver slot (no self-approval). */
    userId?: string | null;
}
export interface PlanInput {
    insideGeofence: boolean;
    flags: readonly IntakeFlag[];
    employee: ApproverDirectory;
    rule?: MobileApprovalRule;
}
export type MobileApprovalPlan = {
    mode: "AUTO_APPROVED";
    status: "AUTO_APPROVED";
    approvers: [];
    reasons: [];
} | {
    mode: "PENDING";
    status: "PENDING";
    approvers: MobileApprover[];
    rule: MobileApprovalRule;
    reasons: IntakeFlag[];
};
/** Routing for one accepted phone punch. */
export declare function planMobilePunchApproval(inp: PlanInput): MobileApprovalPlan;
/** Plain line for the employee after a pending punch. */
export declare function approvalMessage(plan: MobileApprovalPlan): string;
export interface ApprovalDecisionRecord {
    userId: string;
    kinds: MobileApprover["kind"][];
    action: "APPROVE" | "REJECT";
    at: Date;
    comment?: string;
}
/** ApprovalRequest state for one phone punch. */
export interface MobileApprovalState {
    mode: MobileApprovalMode;
    status: MobileApprovalStatus;
    approvers: MobileApprover[];
    rule: MobileApprovalRule;
    decisions: ApprovalDecisionRecord[];
    decidedAt: Date | null;
}
/** Initial state from a plan (AUTO_APPROVED is already final). */
export declare function initialApprovalState(plan: MobileApprovalPlan, at?: Date): MobileApprovalState;
export interface ApprovalDecision {
    userId: string;
    roleKeys?: string[];
    action: "APPROVE" | "REJECT";
    at: Date;
    comment?: string;
}
export type DecideOutcome = "APPLIED" | "IGNORED_FINAL" | "IGNORED_NOT_APPROVER" | "IGNORED_REPEAT";
export declare const isApprovalFinal: (s: Pick<MobileApprovalState, "status">) => boolean;
/** Approver slots this user may act on. */
export declare function approverKindsOf(state: Pick<MobileApprovalState, "approvers">, userId: string, roleKeys?: string[]): MobileApprover["kind"][];
/**
 * Apply one decision. Non-approvers and decisions on a final state are ignored; a user's second decision is
 * ignored (idempotent). ANY_ONE: first decision is final. BOTH: any reject is final; approve when every slot approved.
 */
export declare function decideMobilePunchApproval(state: MobileApprovalState, d: ApprovalDecision): {
    state: MobileApprovalState;
    outcome: DecideOutcome;
};
/** True only for AUTO_APPROVED / APPROVED (what the engine counts, engine/assemble.ts). */
export declare function countsForAttendance(state: Pick<MobileApprovalState, "status"> | MobileApprovalStatus | ApprovalStatus | null | undefined): boolean;
/** MobilePunchDetail + ApprovalRequest as the engine reads it (assemblePunches `mobile` map). */
export declare function toMobilePunchState(insideGeofence: boolean, state: Pick<MobileApprovalState, "status"> | null): MobilePunchState;
