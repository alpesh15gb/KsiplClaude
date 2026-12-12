/* eslint-disable */
export { DEFAULT_POLICY } from "./compute-day.js";
const COMMON = {
    graceInMin: 10, graceOutMin: 10, veryLateAfterMin: 120, otAfterMin: 30,
    windowBeforeMin: 240, windowAfterMin: 360,
};
/** General 09:30-18:30, break 60, full day 450 (7h 30m), half day 240 (Part C 1.1 table). */
export const DEFAULT_SHIFT_GENERAL = {
    type: "FIXED", start: "09:30", end: "18:30", crossesMidnight: false, breakMinutes: 60,
    fullDayMinMinutes: 450, halfDayMinMinutes: 240, ...COMMON,
};
/** Night 22:00-06:00, crossesMidnight, break 30, full day 420, half day 240 (Part C 1.1 examples). */
export const NIGHT_SHIFT = {
    type: "FIXED", start: "22:00", end: "06:00", crossesMidnight: true, breakMinutes: 30,
    fullDayMinMinutes: 420, halfDayMinMinutes: 240, ...COMMON,
};
/** 12-hour 20:00-08:00, crossesMidnight, break 60, full day 660, half day 330 (Part C 1.1 examples). */
export const TWELVE_HOUR = {
    type: "FIXED", start: "20:00", end: "08:00", crossesMidnight: true, breakMinutes: 60,
    fullDayMinMinutes: 660, halfDayMinMinutes: 330, ...COMMON,
};
/** Flexible band 07:00-22:00, 480 required minutes, no core hours (Part C 1.1, 1.2). Add coreStart/coreEnd for marks. */
export const FLEXIBLE_SHIFT = {
    type: "FLEXIBLE", start: "07:00", end: "22:00", crossesMidnight: false, requiredMinutes: 480, breakMinutes: 60,
    fullDayMinMinutes: 450, halfDayMinMinutes: 240, ...COMMON,
};
