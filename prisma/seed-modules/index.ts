// The ONE place module seeds are registered (integrator-owned).
import { attendanceSeed } from "./attendance";
import { leaveSeed } from "./leave";
import { payrollSeed } from "./payroll";
import { assetsSeed } from "./assets";
import { reportsSeed } from "./reports";
import { tasksSeed } from "./tasks";
import { qsSeed } from "./qs";
import type { ModuleSeed } from "./types";

export const MODULE_SEEDS: ModuleSeed[] = [attendanceSeed, leaveSeed, tasksSeed, payrollSeed, assetsSeed, reportsSeed, qsSeed];

export type { ModuleSeed, SeedContext } from "./types";
