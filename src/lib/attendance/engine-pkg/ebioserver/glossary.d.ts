/* eslint-disable */
export declare const VERIFICATION_TYPES: ReadonlyArray<{
    value: number;
    label: string;
}>;
/** Tenant default for new employees (Part A 2.5): 0 = any method. */
export declare const DEFAULT_VERIFICATION_TYPE = 0;
export declare function isVerificationValue(v: unknown): v is number;
/** Value -> manual label, or null if not in the glossary. Accepts "15" as well as 15. */
export declare function verificationLabel(value: number | string): string | null;
/** Manual label -> value (case, spacing and "+" spacing ignored), or null. */
export declare function verificationValue(label: string): number | null;
