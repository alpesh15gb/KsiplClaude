/* eslint-disable */
import { mobileDedupeKey } from "../intake/dedupe.js";
import { approvalMessage, planMobilePunchApproval, } from "./approval.js";
import { MESSAGES, MOBILE_DEFAULTS, parseMobilePunchBody, punchLocalOf, validateMobilePunch, } from "./validate.js";
export const HANDLER_MESSAGES = {
    signIn: "Sign in again to punch.",
    error: "Couldn't record the punch. Try again in a minute.",
    duplicate: "This punch was already recorded.",
    method: "Use POST to punch.",
};
const MAX_BODY_CHARS = 16384;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
async function readJson(req) {
    try {
        const text = await req.text();
        if (text.length > MAX_BODY_CHARS)
            return null;
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
function duplicateReply(prior) {
    if (prior.outcome === "REJECTED_VALIDATION") // a retry of a refused punch gets the same refusal
        return reply(422, { status: "REJECTED", duplicate: true, message: prior.message ?? HANDLER_MESSAGES.error });
    return reply(200, { status: "DUPLICATE", originalOutcome: prior.outcome, message: HANDLER_MESSAGES.duplicate });
}
/**
 * POST /api/attendance/mobile-punch (sketch 2h). 401 no session, 400 bad body, 200 DUPLICATE for a known
 * clientMutationId, 403 phone punch not switched on by HR, 422 validation (OfflineSyncLog REJECTED_VALIDATION,
 * nothing stored), 201 APPLIED (RawPunch MOBILE + MobilePunchDetail + ApprovalRequest + OfflineSyncLog in one
 * transaction; approvalStatus AUTO_APPROVED inside the fence, PENDING to manager + HR outside).
 */
export function createMobilePunchHandler(deps) {
    const now = deps.now ?? (() => new Date());
    return async function handleMobilePunch(req, session) {
        const receivedAt = now();
        if (!session?.employeeId || !session.tenantId)
            return reply(401, { status: "REJECTED", message: HANDLER_MESSAGES.signIn });
        if (req.method && req.method.toUpperCase() !== "POST")
            return reply(405, { status: "REJECTED", message: HANDLER_MESSAGES.method });
        const { tenantId } = session;
        const employeeId = session.employeeId;
        const userId = session.userId ?? null;
        const json = await readJson(req);
        const parsed = parseMobilePunchBody(json);
        if (!parsed.ok)
            return reply(parsed.status, { status: "REJECTED", code: parsed.code, message: parsed.message });
        const b = parsed.body;
        try {
            const prior = await deps.store.findOfflineSyncLog(tenantId, b.clientMutationId);
            if (prior) {
                if (prior.employeeId !== employeeId) // another employee's outbox id: never reveal or reuse it
                    return reply(400, { status: "REJECTED", code: "BAD_BODY", message: MESSAGES.badBody });
                return duplicateReply(prior);
            }
            const date = punchLocalOf(b).slice(0, 10);
            const settings = await deps.loadSettings(tenantId, employeeId, date);
            const [fences, selfieDocument] = settings.mobilePunchEnabled
                ? await Promise.all([
                    deps.loadGeofences(tenantId, employeeId, date),
                    b.selfieDocumentId ? deps.findSelfieDocument(tenantId, b.selfieDocumentId) : Promise.resolve(null),
                ])
                : [[], null];
            const v = validateMobilePunch(json, settings, { tenantId, employeeId, serverNow: receivedAt, fences, selfieDocument });
            if (!v.ok)
                return await refuse(v);
            const directory = v.needsApproval && deps.loadApprovers
                ? await deps.loadApprovers(tenantId, employeeId, date) : { reportingManagerUserId: null };
            const plan = planMobilePunchApproval({ insideGeofence: v.fence.inside, flags: v.flags,
                employee: { ...directory, userId: directory.userId ?? userId },
                rule: settings.approvalRule ?? MOBILE_DEFAULTS.approvalRule });
            const pending = plan.mode === "PENDING";
            const dedupeKey = mobileDedupeKey(tenantId, b.clientMutationId);
            const out = { applied: false, approvalRequestId: null };
            try {
                await deps.ingest(deps.store, { tenantId, integration: null, source: "MOBILE", deliveryId: null, now: receivedAt }, [v.ingestInput], async (tx, st) => {
                    if (st.inserted > 0) {
                        out.applied = true;
                        if (deps.openApprovalRequest) {
                            const message = !pending ? v.fence.message : v.fence.inside ? plan.reasons.join(", ") : v.fence.message;
                            out.approvalRequestId = (await deps.openApprovalRequest(tx, {
                                tenantId, employeeId, userId, dedupeKey, punchLocal: v.punchLocal, direction: b.direction,
                                flags: v.flags, message, mode: plan.mode, status: plan.status, approvers: plan.approvers,
                                rule: plan.mode === "PENDING" ? plan.rule : "ANY_ONE", reasons: plan.reasons,
                                insideGeofence: v.fence.inside, geofenceId: v.fence.geofenceId, distanceM: v.fence.distanceM,
                            })) ?? null;
                        }
                        await tx.insertMobilePunchDetail({ ...v.detail, dedupeKey });
                        await tx.insertOfflineSyncLog({ tenantId, employeeId, clientMutationId: b.clientMutationId,
                            kind: "ATTENDANCE_PUNCH", outcome: "APPLIED", message: null });
                    }
                    else { // a concurrent retry inserted it first
                        await tx.insertOfflineSyncLog({ tenantId, employeeId, clientMutationId: b.clientMutationId,
                            kind: "ATTENDANCE_PUNCH", outcome: "DUPLICATE", message: null });
                    }
                });
            }
            catch (err) {
                // A concurrent twin may have committed its OfflineSyncLog first (unique key): answer DUPLICATE.
                const twin = await deps.store.findOfflineSyncLog(tenantId, b.clientMutationId).catch(() => null);
                if (twin && twin.employeeId === employeeId)
                    return duplicateReply(twin);
                throw err;
            }
            if (!out.applied)
                return reply(200, { status: "DUPLICATE", originalOutcome: "APPLIED", message: HANDLER_MESSAGES.duplicate });
            return reply(201, {
                status: "APPLIED",
                punchLocal: v.punchLocal,
                direction: b.direction,
                insideGeofence: v.fence.inside,
                geofenceId: v.fence.geofenceId,
                distanceM: v.fence.distanceM,
                flags: v.flags,
                needsApproval: pending,
                approvalStatus: plan.status,
                ...(out.approvalRequestId ? { approvalRequestId: out.approvalRequestId } : {}),
                message: pending
                    ? `${approvalMessage(plan)}${v.fence.inside ? "" : ` ${v.fence.message}`}`
                    : v.fence.message,
            });
        }
        catch {
            return reply(500, { status: "ERROR", message: HANDLER_MESSAGES.error });
        }
        /** Refusal after a parsable body: OfflineSyncLog REJECTED_VALIDATION so the app shows "Couldn't send". */
        async function refuse(r) {
            try {
                await deps.store.transaction((tx) => tx.insertOfflineSyncLog({
                    tenantId, employeeId, clientMutationId: b.clientMutationId, kind: "ATTENDANCE_PUNCH",
                    outcome: "REJECTED_VALIDATION", message: r.message,
                }));
            }
            catch {
                // audit only; a concurrent identical refusal may already hold the key
            }
            return reply(r.status, { status: "REJECTED", code: r.code, message: r.message });
        }
    };
}
