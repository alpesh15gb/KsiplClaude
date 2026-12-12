// Which leave policy applies to an employee (spec §6.4): lowest priority number that matches.
import type { ISODate } from "./dates";
import type { EmployeeLite } from "./types";

export type AssignmentRule = {
  id: string;
  policyId: string;
  priority: number;
  employmentTypeIds: string[];
  branchIds: string[];
  departmentIds: string[];
  designationLevels: number[];
  gradeIds: string[];
  employeeIds: string[];
  validFrom: ISODate;
  validTo: ISODate | null;
};

export function ruleMatches(rule: AssignmentRule, e: EmployeeLite, on: ISODate): boolean {
  if (rule.validFrom > on || (rule.validTo && rule.validTo < on)) return false;
  const inList = (list: string[], v: string | null | undefined) => list.length === 0 || (!!v && list.includes(v));
  if (rule.employeeIds.length && !rule.employeeIds.includes(e.id)) return false;
  if (!inList(rule.employmentTypeIds, e.employmentTypeId)) return false;
  if (!inList(rule.branchIds, e.branchId)) return false;
  if (!inList(rule.departmentIds, e.departmentId)) return false;
  if (!inList(rule.gradeIds, e.gradeId)) return false;
  if (rule.designationLevels.length && (e.designationLevel == null || !rule.designationLevels.includes(e.designationLevel))) return false;
  return true;
}

export function pickPolicy(rules: AssignmentRule[], e: EmployeeLite, on: ISODate): AssignmentRule | null {
  return [...rules].sort((a, b) => a.priority - b.priority).find((r) => ruleMatches(r, e, on)) ?? null;
}

/** "Contract · Pune branch" style summary of a rule, given name lookups. */
export function describeRule(rule: AssignmentRule, names: (kind: "employmentType" | "branch" | "department" | "grade" | "employee", id: string) => string): string {
  const parts: string[] = [];
  if (rule.employeeIds.length) parts.push(rule.employeeIds.map((id) => names("employee", id)).join(", "));
  if (rule.employmentTypeIds.length) parts.push(rule.employmentTypeIds.map((id) => names("employmentType", id)).join(" or "));
  if (rule.branchIds.length) parts.push(rule.branchIds.map((id) => names("branch", id)).join(" or "));
  if (rule.departmentIds.length) parts.push(rule.departmentIds.map((id) => names("department", id)).join(" or "));
  if (rule.gradeIds.length) parts.push(rule.gradeIds.map((id) => names("grade", id)).join(" or "));
  if (rule.designationLevels.length) parts.push(`Level ${rule.designationLevels.join(", ")}`);
  return parts.length ? parts.join(" AND ") : "Everyone";
}
