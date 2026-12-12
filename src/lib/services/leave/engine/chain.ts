// Who approves a leave request (spec §6.11, §3.9 default chains).
// Reporting manager; plus the next-level manager when working days exceed the
// long-leave threshold; HR after the manager for maternity/paternity. No manager
// above (the MD) = auto-approved. An approver never approves their own request.

export type ChainStep = { order: number; approverEmployeeId: string; role: "MANAGER" | "NEXT_MANAGER" | "HR" };

export type ChainInput = {
  requesterId: string;
  managerOf: (employeeId: string) => string | null;
  days: number;
  longLeaveThreshold: number | null;
  hrApproves: boolean;
  hrApproverIds: string[];
  /** Approver on leave who set a delegate: approverId -> delegateId */
  delegateOf?: (approverId: string) => string | null;
};

export function buildChain(input: ChainInput): ChainStep[] {
  const steps: ChainStep[] = [];
  const seen = new Set<string>([input.requesterId]);
  const sub = (id: string | null) => {
    if (!id) return null;
    const d = input.delegateOf?.(id);
    return d && d !== input.requesterId ? d : id;
  };
  let order = 1;
  const manager = sub(input.managerOf(input.requesterId));
  if (manager && !seen.has(manager)) {
    steps.push({ order: order++, approverEmployeeId: manager, role: "MANAGER" });
    seen.add(manager);
  }
  if (manager && input.longLeaveThreshold !== null && input.days > input.longLeaveThreshold) {
    const next = sub(input.managerOf(input.managerOf(input.requesterId) ?? manager));
    if (next && !seen.has(next)) {
      steps.push({ order: order++, approverEmployeeId: next, role: "NEXT_MANAGER" });
      seen.add(next);
    }
  }
  if (input.hrApproves) {
    const hr = input.hrApproverIds.filter((id) => !seen.has(id));
    for (const id of hr) steps.push({ order, approverEmployeeId: id, role: "HR" }); // parallel: any HR Admin decides
    if (hr.length) order++;
  }
  return steps;
}
