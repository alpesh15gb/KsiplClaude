// Setup checklist (ui-guide §7.13, spec §4.1): what an HR Admin still needs to
// do before attendance and the first payroll can run. Computed live.
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { STATE_BY_CODE } from "@/lib/constants/india";
import { ACTIVE_STATUSES } from "./org-common";
import { missingMachineIdWhere } from "@/lib/attendance/identity";
import { istDate, dateOnly } from "@/lib/attendance/geo";

export type SetupStepState = "done" | "pending" | "later";

export type SetupStep = {
  key: string;
  title: string;
  /** One line on what this step is about and why it matters. */
  why: string;
  state: SetupStepState;
  /** Short status, e.g. "6 branches" or "4 people have no manager". */
  status: string;
  /** Extra hint shown under the status when something needs attention. */
  hint?: string;
  href: string;
  action: string;
};

const n = (count: number, one: string, many = one + "s") => `${count} ${count === 1 ? one : many}`;

export async function getSetupChecklist(ctx: AppContext): Promise<{ steps: SetupStep[]; done: number; total: number }> {
  const T = ctx.tenant.id;
  const active = { tenantId: T, status: { in: ACTIVE_STATUSES } };
  const [
    tenant,
    entities,
    branches,
    registrations,
    deptCount,
    deptNoHead,
    desigCount,
    typeCount,
    empCount,
    noManager,
    noLogin,
    noDept,
    noDesig,
  ] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: T } }),
    prisma.legalEntity.findMany({ where: { tenantId: T, isActive: true } }),
    prisma.branch.findMany({ where: { tenantId: T, isActive: true }, select: { legalEntityId: true, stateCode: true } }),
    prisma.stateRegistration.findMany({ where: { tenantId: T, type: "PT" }, select: { legalEntityId: true, stateCode: true } }),
    prisma.department.count({ where: { tenantId: T, isActive: true } }),
    prisma.department.count({ where: { tenantId: T, isActive: true, headId: null } }),
    prisma.designation.count({ where: { tenantId: T, isActive: true } }),
    prisma.employmentType.count({ where: { tenantId: T, isActive: true } }),
    prisma.employee.count({ where: active }),
    prisma.employee.count({ where: { ...active, reportingManagerId: null } }),
    prisma.employee.count({ where: { ...active, user: { is: null } } }),
    prisma.employee.count({ where: { ...active, departmentId: null } }),
    prisma.employee.count({ where: { ...active, designationId: null } }),
  ]);

  const steps: SetupStep[] = [];

  // 1. Company details
  const def = entities.find((e) => e.isDefault) ?? entities[0];
  const missingAddress = def ? [!def.addressLine1 && "address", !def.stateCode && "state", !def.pincode && "PIN code"].filter(Boolean) : [];
  steps.push({
    key: "company",
    title: "Company details",
    why: "Your company name, registered address and working week. Payslips and letters use these.",
    state: def && missingAddress.length === 0 && tenant.name.trim() ? "done" : "pending",
    status: !def ? "No legal entity yet" : missingAddress.length ? `Registered address is missing the ${missingAddress.join(", ")}` : `${def.name}`,
    href: "/organization",
    action: def ? "Review" : "Add details",
  });

  // 2. Statutory IDs
  const needIds = entities.filter((e) => !e.pan || !e.tan);
  const noPfEsic = entities.filter((e) => !e.pfEstablishmentCode || !e.esicCode);
  steps.push({
    key: "statutory",
    title: "Statutory IDs",
    why: "PAN and TAN for each legal entity are needed for TDS. Add PF and ESIC codes once you're registered.",
    state: entities.length > 0 && needIds.length === 0 ? "done" : "pending",
    status: entities.length === 0 ? "Add a legal entity first" : needIds.length ? `${n(needIds.length, "entity", "entities")} missing PAN or TAN` : `PAN and TAN added for ${n(entities.length, "entity", "entities")}`,
    hint: noPfEsic.length ? `${noPfEsic.map((e) => e.tradeName ?? e.name).join(", ")}: PF or ESIC code not added. Payroll will skip PF/ESIC until you add it.` : undefined,
    href: "/organization#legal-entities",
    action: needIds.length ? "Add IDs" : "Review",
  });

  // 3. Branches & sites
  steps.push({
    key: "branches",
    title: "Branches and sites",
    why: "Where people work. The branch state decides Professional Tax, LWF and the holiday list.",
    state: branches.length > 0 ? "done" : "pending",
    status: branches.length ? n(branches.length, "active branch", "active branches") : "No branches yet",
    href: "/organization/branches",
    action: branches.length ? "Review" : "Add branch",
  });

  // 4. PT registrations for every PT state the company works in
  const ptPairs = new Map<string, { legalEntityId: string; stateCode: string }>();
  for (const b of branches) if (STATE_BY_CODE[b.stateCode]?.pt) ptPairs.set(`${b.legalEntityId}:${b.stateCode}`, b);
  const haveReg = new Set(registrations.map((r) => `${r.legalEntityId}:${r.stateCode}`));
  const missingPt = [...ptPairs.entries()].filter(([k]) => !haveReg.has(k)).map(([, v]) => v);
  const entityName = (id: string) => {
    const e = entities.find((x) => x.id === id);
    return e?.tradeName ?? e?.name ?? "Entity";
  };
  steps.push({
    key: "registrations",
    title: "Professional Tax registrations",
    why: "Each legal entity needs a PT registration in every state where it has a branch that levies PT.",
    state: branches.length === 0 ? "pending" : missingPt.length === 0 ? "done" : "pending",
    status:
      branches.length === 0
        ? "Add branches first"
        : ptPairs.size === 0
          ? "None of your branch states levy PT"
          : missingPt.length
            ? `${n(missingPt.length, "registration")} missing`
            : `All ${n(ptPairs.size, "state")} covered`,
    hint: missingPt.length ? missingPt.map((m) => `${entityName(m.legalEntityId)} in ${STATE_BY_CODE[m.stateCode]?.name ?? m.stateCode}`).join(" · ") : undefined,
    href: "/organization#legal-entities",
    action: missingPt.length ? "Add registration" : "Review",
  });

  // 5. Departments
  steps.push({
    key: "departments",
    title: "Departments",
    why: "Group people into teams. Departments feed the org chart, reports and cost centres.",
    state: deptCount > 0 ? "done" : "pending",
    status: deptCount ? n(deptCount, "department") : "No departments yet",
    hint: deptCount && deptNoHead ? `${n(deptNoHead, "department")} without a head` : undefined,
    href: "/organization/departments",
    action: deptCount ? "Review" : "Add department",
  });

  // 6. Designations
  steps.push({
    key: "designations",
    title: "Designations",
    why: "Job titles with a level. Levels set the default order in the org chart and approval routing.",
    state: desigCount > 0 ? "done" : "pending",
    status: desigCount ? n(desigCount, "designation") : "No designations yet",
    href: "/organization/designations",
    action: desigCount ? "Review" : "Add designation",
  });

  // 7. Employment types
  steps.push({
    key: "employment-types",
    title: "Employment types",
    why: "Permanent, contract, intern and so on, with default probation, notice and PF/ESI settings.",
    state: typeCount > 0 ? "done" : "pending",
    status: typeCount ? n(typeCount, "employment type") : "None yet",
    href: "/master-data?tab=employment-types",
    action: typeCount ? "Review" : "Add type",
  });

  // 8. Employees
  const peopleGaps = [noDept && `${n(noDept, "person", "people")} without a department`, noDesig && `${n(noDesig, "person", "people")} without a designation`].filter(Boolean);
  steps.push({
    key: "employees",
    title: "Employees added",
    why: "Add people one by one or import them from Excel.",
    state: empCount > 1 ? "done" : "pending",
    status: empCount ? n(empCount, "active employee") : "No employees yet",
    hint: peopleGaps.length ? peopleGaps.join(" · ") : undefined,
    href: "/people",
    action: empCount > 1 ? "Open people" : "Add employees",
  });

  // 9. Reporting managers (everyone except the top person)
  const withoutManager = Math.max(0, noManager - 1);
  steps.push({
    key: "managers",
    title: "Reporting managers set",
    why: "Everyone except the person at the top needs a reporting manager, so approvals reach the right person.",
    state: empCount > 1 && withoutManager === 0 ? "done" : "pending",
    status: empCount <= 1 ? "Add employees first" : withoutManager ? `${n(withoutManager, "person", "people")} without a manager` : "Everyone has a manager",
    hint: noManager > 1 ? "One person at the top (usually the MD) can have no manager; everyone else needs one." : undefined,
    href: "/hierarchy",
    action: withoutManager ? "Set managers" : "Review",
  });

  // 10. Logins
  steps.push({
    key: "logins",
    title: "App logins invited",
    why: "People need a login to punch on mobile, apply for leave and see payslips.",
    state: empCount > 0 && noLogin === 0 ? "done" : "pending",
    status: empCount === 0 ? "Add employees first" : noLogin ? `${n(noLogin, "person", "people")} without a login` : "Everyone can sign in",
    href: "/people",
    action: noLogin ? "Invite" : "Review",
  });

  // 11. Attendance device: done once an eBioServer connection is switched on.
  const today = dateOnly(istDate());
  const [connections, activeConnections, missingMachineId] = await Promise.all([
    prisma.biometricIntegration.count({ where: { tenantId: T } }),
    prisma.biometricIntegration.count({ where: { tenantId: T, isActive: true } }),
    prisma.employee.count({ where: { ...active, ...missingMachineIdWhere(today) } }),
  ]);
  steps.push({
    key: "devices",
    title: "Attendance device",
    why: "Connect your eBioServer so punches from the biometric machines flow in on their own.",
    state: activeConnections > 0 ? "done" : "later",
    status: activeConnections > 0 ? n(activeConnections, "connection") + " on" : connections > 0 ? "Connection added but switched off" : "Not connected yet",
    href: "/devices",
    action: activeConnections > 0 ? "Review" : "Set up",
  });

  // 12. Machine IDs: everyone who punches on the machine needs one, or their punches stay unmatched.
  steps.push({
    key: "machine-ids",
    title: "Machine IDs set",
    why: "Each person who punches on the biometric machine needs their Machine ID (the user ID on the machine), or their punches can't be matched.",
    state: missingMachineId === 0 ? "done" : "pending",
    status: missingMachineId === 0 ? "Everyone who uses the machine has a Machine ID" : `${n(missingMachineId, "person", "people")} without a Machine ID`,
    hint: missingMachineId > 0 ? "Add it under Employment details on each profile. Unmatched punches can also be linked from Devices." : undefined,
    href: missingMachineId > 0 ? "/people?missing=biometric" : "/devices?tab=unmapped",
    action: missingMachineId > 0 ? "Fix" : "Review",
  });

  const done = steps.filter((s) => s.state === "done").length;
  return { steps, done, total: steps.length };
}
