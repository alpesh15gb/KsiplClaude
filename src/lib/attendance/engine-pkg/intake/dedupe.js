/* eslint-disable */
import { createHash } from "node:crypto";
import { parseLocal } from "../time.js";
/**
 * The one hard key for biometric punches: sha256(tenantId | ebioCode | canonical LogDate).
 * No device serial: the SOAP log results carry the device NAME, so every source must hash the same punch alike.
 * Same employee + same second on two devices = one row (accepted, physically implausible).
 */
export function dedupeKey(tenantId, ebioCode, logDateCanonical) {
    if (parseLocal(logDateCanonical) !== logDateCanonical)
        throw new Error("LogDate must be canonical yyyy-MM-dd HH:mm:ss");
    return createHash("sha256").update([tenantId, ebioCode, logDateCanonical].join("|")).digest("hex");
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Mobile key: sha256(tenantId | "MOBILE" | clientMutationId). Never equal to a device key. */
export function mobileDedupeKey(tenantId, clientMutationId) {
    if (!UUID.test(clientMutationId))
        throw new Error("clientMutationId must be a UUID");
    return createHash("sha256").update([tenantId, "MOBILE", clientMutationId.toLowerCase()].join("|")).digest("hex");
}
export const isUuid = (s) => UUID.test(s);
