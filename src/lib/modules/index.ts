// The ONE place modules are registered (integrator-owned). Order = order in
// the sidebar where two modules insert into the same spot.
import { attendanceModule } from "./attendance";
import { leaveModule } from "./leave";
import { payrollModule } from "./payroll";
import { assetsModule } from "./assets";
import { contractorsModule } from "./contractors";
import { documentsModule } from "./documents";
import { expensesModule } from "./expenses";
import { reportsModule } from "./reports";
import { tasksModule } from "./tasks";

export const MODULE_DEFS = [attendanceModule, leaveModule, tasksModule, payrollModule, assetsModule, documentsModule, expensesModule, contractorsModule, reportsModule] as const;

type PermOf<M> = M extends { permissions?: readonly { key: infer K }[] } ? K : never;
/** Every permission key declared by a module. */
export type ModulePermission = PermOf<(typeof MODULE_DEFS)[number]>;

export type { ModuleDef, NavGroupKey } from "./define";
