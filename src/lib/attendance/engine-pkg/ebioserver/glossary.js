/* eslint-disable */
// Verification type glossary (API manual p34; attendance-integration.md Part A 2.5; facts.md).
// Send the Value (0-29, 200), never the manual's "S No" column (Part A 2.4 #12). The webhook's
// VerificationType is a free-text label, not this number.
export const VERIFICATION_TYPES = [
    { value: 0, label: "Finger vein or Face or Fingerprint or Card or Password" },
    { value: 1, label: "Only Fingerprint" },
    { value: 2, label: "User ID verification" },
    { value: 3, label: "Only Password" },
    { value: 4, label: "Only Card" },
    { value: 5, label: "Fingerprint or Password" },
    { value: 6, label: "Fingerprint or Card" },
    { value: 7, label: "Card or Password" },
    { value: 8, label: "User ID + Fingerprint" },
    { value: 9, label: "Fingerprint + Password" },
    { value: 10, label: "Card + Fingerprint" },
    { value: 11, label: "Card + Password" },
    { value: 12, label: "Fingerprint + Password + Card" },
    { value: 13, label: "User ID + Fingerprint + Password" },
    { value: 14, label: "User ID + Fingerprint or Card + Fingerprint" },
    { value: 15, label: "Face" },
    { value: 16, label: "Face + Fingerprint" },
    { value: 17, label: "Face + Password" },
    { value: 18, label: "Face + Card" },
    { value: 19, label: "Face + Fingerprint + Card" },
    { value: 20, label: "Face + Fingerprint + Password" },
    { value: 21, label: "Finger Vein" },
    { value: 22, label: "Finger Vein + Password" },
    { value: 23, label: "Finger Vein + Card" },
    { value: 24, label: "Finger Vein + Password + Card" },
    { value: 25, label: "Palm print" },
    { value: 26, label: "Palm print + Card" },
    { value: 27, label: "Palm print + Face" },
    { value: 28, label: "Palm print + Fingerprint" },
    { value: 29, label: "Palm print + Fingerprint + Face" },
    { value: 200, label: "Other" },
];
/** Tenant default for new employees (Part A 2.5): 0 = any method. */
export const DEFAULT_VERIFICATION_TYPE = 0;
const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").replace(/\s*\+\s*/g, " + ").trim();
const BY_VALUE = new Map(VERIFICATION_TYPES.map((v) => [v.value, v.label]));
const BY_LABEL = new Map(VERIFICATION_TYPES.map((v) => [norm(v.label), v.value]));
export function isVerificationValue(v) {
    return typeof v === "number" && BY_VALUE.has(v);
}
/** Value -> manual label, or null if not in the glossary. Accepts "15" as well as 15. */
export function verificationLabel(value) {
    const n = typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
    return typeof n === "number" ? BY_VALUE.get(n) ?? null : null;
}
/** Manual label -> value (case, spacing and "+" spacing ignored), or null. */
export function verificationValue(label) {
    return BY_LABEL.get(norm(label)) ?? null;
}
