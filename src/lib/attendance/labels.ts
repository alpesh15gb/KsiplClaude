// Plain-language labels for attendance settings. Client-safe (no server imports).
export type AttendanceSourceKey = "BIOMETRIC" | "MOBILE" | "BOTH";
export type OutsidePolicyKey = "BLOCK" | "FLAG";

export const SOURCE_LABEL: Record<AttendanceSourceKey, string> = {
  BIOMETRIC: "Biometric machine",
  MOBILE: "Phone selfie + location",
  BOTH: "Both",
};

/** Employee-level wording ("Follow branch setting" = null). */
export const EMPLOYEE_SOURCE_LABEL: Record<AttendanceSourceKey, string> = {
  BIOMETRIC: "Biometric only",
  MOBILE: "Phone only",
  BOTH: "Both (machine or phone)",
};

export const OUTSIDE_LABEL: Record<OutsidePolicyKey, string> = {
  BLOCK: "Refuse the punch",
  FLAG: "Allow and send for approval",
};

export const SOURCE_SHORT: Record<AttendanceSourceKey, string> = { BIOMETRIC: "Machine", MOBILE: "Phone", BOTH: "Machine + phone" };

export function effectiveSource(employee: AttendanceSourceKey | null | undefined, branch: AttendanceSourceKey | null | undefined): AttendanceSourceKey {
  return employee ?? branch ?? "BIOMETRIC";
}

export const allowsPhone = (s: AttendanceSourceKey) => s === "MOBILE" || s === "BOTH";
export const allowsMachine = (s: AttendanceSourceKey) => s === "BIOMETRIC" || s === "BOTH";

export const MACHINE_ID_HINT = "The user ID on the biometric machine. Can differ from the Employee ID.";
