/* eslint-disable */
/**
 * The one hard key for biometric punches: sha256(tenantId | ebioCode | canonical LogDate).
 * No device serial: the SOAP log results carry the device NAME, so every source must hash the same punch alike.
 * Same employee + same second on two devices = one row (accepted, physically implausible).
 */
export declare function dedupeKey(tenantId: string, ebioCode: string, logDateCanonical: string): string;
/** Mobile key: sha256(tenantId | "MOBILE" | clientMutationId). Never equal to a device key. */
export declare function mobileDedupeKey(tenantId: string, clientMutationId: string): string;
export declare const isUuid: (s: string) => boolean;
