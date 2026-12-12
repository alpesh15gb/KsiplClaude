// Compile-time check that the copied unions in src/shared/roles.ts match the
// server's rbac.ts. If someone adds a role or permission on one side only,
// `npx tsc --noEmit` fails here. Nothing in this file runs.
import type { AppRole as ServerRole, CorePermission as ServerPermission, ProfileAccess as ServerAccess } from "@/lib/rbac";
import type { EmployeeStatus as DbStatus } from "@prisma/client";
import type { AppRole, CorePermission as Permission, ProfileAccess, EmployeeStatus } from "@/shared/roles";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

export type ContractChecks = [
  Assert<Same<AppRole, ServerRole>>,
  Assert<Same<Permission, ServerPermission>>,
  Assert<Same<ProfileAccess, ServerAccess>>,
  Assert<Same<EmployeeStatus, DbStatus>>,
];
