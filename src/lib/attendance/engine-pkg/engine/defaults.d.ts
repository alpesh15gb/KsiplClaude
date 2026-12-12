/* eslint-disable */
import type { ShiftRule } from "./compute-day.js";
export { DEFAULT_POLICY } from "./compute-day.js";
/** General 09:30-18:30, break 60, full day 450 (7h 30m), half day 240 (Part C 1.1 table). */
export declare const DEFAULT_SHIFT_GENERAL: ShiftRule;
/** Night 22:00-06:00, crossesMidnight, break 30, full day 420, half day 240 (Part C 1.1 examples). */
export declare const NIGHT_SHIFT: ShiftRule;
/** 12-hour 20:00-08:00, crossesMidnight, break 60, full day 660, half day 330 (Part C 1.1 examples). */
export declare const TWELVE_HOUR: ShiftRule;
/** Flexible band 07:00-22:00, 480 required minutes, no core hours (Part C 1.1, 1.2). Add coreStart/coreEnd for marks. */
export declare const FLEXIBLE_SHIFT: ShiftRule;
