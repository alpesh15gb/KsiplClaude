// HRMS API v1 contract: shifts and my roster (zod only, shared with the mobile app).
// Times are "HH:mm" IST wall clock; dates "YYYY-MM-DD"; instants "YYYY-MM-DDTHH:mm" local (IST).
import { z } from "zod";

export const SHIFT_TYPES = ["FIXED", "FLEXIBLE"] as const;

export const ShiftSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(SHIFT_TYPES),
  startTime: z.string(),
  endTime: z.string(),
  crossesMidnight: z.boolean(),
  breakMinutes: z.number().int(),
  /** Flexible shifts: hours needed in the band. */
  requiredMinutes: z.number().int().nullable(),
  coreStart: z.string().nullable(),
  coreEnd: z.string().nullable(),
  graceInMin: z.number().int(),
  fullDayMinMinutes: z.number().int(),
  halfDayMinMinutes: z.number().int(),
  /** Hex colour for chips, e.g. "#0B6E73". */
  colour: z.string().nullable(),
  /** "9:30 AM – 6:30 PM" */
  timingsLabel: z.string(),
});
export type ShiftSummary = z.infer<typeof ShiftSummarySchema>;

export const ShiftListResponseSchema = z.array(ShiftSummarySchema);
export type ShiftListResponse = z.infer<typeof ShiftListResponseSchema>;

/** Where a roster day came from: an HR change (MANUAL/CSV/ROSTER) or the standing plan (PLAN/ROTATION). */
export const ROSTER_SOURCES = ["MANUAL", "CSV", "ROSTER", "ROTATION", "PLAN", "NONE"] as const;

export const MyRosterDaySchema = z.object({
  date: z.string(),
  /** "Wed, 10 Dec" */
  label: z.string(),
  isWeeklyOff: z.boolean(),
  isHalfDayOff: z.boolean(),
  source: z.enum(ROSTER_SOURCES),
  shift: ShiftSummarySchema.nullable(),
  /** Shift start/end on this attendance date; a night shift ends the next day. Null when off or unassigned. */
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
});
export type MyRosterDay = z.infer<typeof MyRosterDaySchema>;

export const MyRosterQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
});

export const MyRosterResponseSchema = z.object({
  from: z.string(),
  to: z.string(),
  days: z.array(MyRosterDaySchema),
});
export type MyRosterResponse = z.infer<typeof MyRosterResponseSchema>;
