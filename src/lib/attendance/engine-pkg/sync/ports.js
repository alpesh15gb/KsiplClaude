/* eslint-disable */
/** True when cloud-side SOAP jobs may call this integration directly. */
export const cloudCallsDirect = (i) => (i.connectionMode ?? "DIRECT") === "DIRECT";
/** Ingest context for an API source of one integration. */
export function ingestContext(deps, integ, source, now) {
    return { tenantId: integ.tenantId, integration: integ, source, deliveryId: null, now, ...(deps.notifyHr ? { notifyHr: deps.notifyHr } : {}) };
}
export const nowOf = (deps) => (deps.now ? deps.now() : new Date());
