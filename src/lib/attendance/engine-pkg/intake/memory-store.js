/* eslint-disable */
const deepFreeze = (o) => {
    if (o && typeof o === "object" && !Object.isFrozen(o) && !(o instanceof Date)) {
        Object.freeze(o);
        for (const v of Object.values(o))
            deepFreeze(v);
    }
    return o;
};
const cloneRow = (r) => {
    const c = {};
    for (const [k, v] of Object.entries(r)) {
        c[k] = v instanceof Date ? new Date(v.getTime()) : Array.isArray(v) ? [...v]
            : v && typeof v === "object" ? structuredClone(v) : v;
    }
    return c;
};
/** Creates an in-memory IntakeStore. Transactions are serialised (one at a time), so a rollback never clobbers another. */
export function createMemoryIntakeStore(seed = {}) {
    const now = seed.now ?? (() => new Date());
    const integrations = [...(seed.integrations ?? [])].map(cloneRow);
    let devices = [...(seed.devices ?? [])].map(cloneRow);
    const identities = [...(seed.identities ?? [])].map(cloneRow);
    const locked = new Set((seed.lockedDays ?? []).map((l) => `${l.tenantId}|${l.employeeId}|${l.date}`));
    let punches = (seed.rawPunches ?? []).map((r) => deepFreeze(cloneRow(r)));
    let punchKeys = new Set(punches.map((p) => `${p.tenantId}|${p.dedupeKey}`));
    let deliveries = [];
    let jobs = new Map();
    let details = [];
    let syncLogs = (seed.offlineSyncLogs ?? []).map((r) => deepFreeze(cloneRow(r)));
    const stats = { committed: 0, rolledBack: 0 };
    const failures = new Map();
    let standaloneFails = false;
    let lock = Promise.resolve();
    const maybeFail = (m) => {
        const f = failures.get(m);
        if (!f)
            return;
        if (--f.times <= 0)
            failures.delete(m);
        throw f.error;
    };
    const pushDelivery = (row) => {
        if (deliveries.some((d) => d.id === row.id))
            throw new Error(`duplicate WebhookDelivery id ${row.id}`);
        deliveries = [...deliveries, deepFreeze(cloneRow(row))];
    };
    const tx = {
        async existingDedupeKeys(tenantId, keys) {
            maybeFail("existingDedupeKeys");
            return new Set(keys.filter((k) => punchKeys.has(`${tenantId}|${k}`)));
        },
        async lockedDays(tenantId, pairs) {
            maybeFail("lockedDays");
            return new Set(pairs.filter((p) => locked.has(`${tenantId}|${p.employeeId}|${p.date}`)).map((p) => `${p.employeeId}|${p.date}`));
        },
        async insertRawPunches(rows) {
            maybeFail("insertRawPunches");
            let n = 0;
            for (const r of rows) {
                const k = `${r.tenantId}|${r.dedupeKey}`;
                if (punchKeys.has(k))
                    continue; // ON CONFLICT (tenantId, dedupeKey) DO NOTHING
                punchKeys = new Set(punchKeys).add(k);
                punches = [...punches, deepFreeze({ ...cloneRow(r), id: r.id ?? `rp_${punches.length + 1}` })];
                n++;
            }
            return n;
        },
        async enqueueRecompute(list) {
            maybeFail("enqueueRecompute");
            const t = now().getTime();
            const next = new Map(jobs);
            for (const j of list) {
                const k = `${j.tenantId}|${j.employeeId}|${j.attendanceDate}`;
                const prev = next.get(k);
                const want = t + 60000;
                if (!prev)
                    next.set(k, { ...j, notBefore: new Date(want), createdAt: new Date(t) });
                else
                    next.set(k, { ...prev, reason: j.reason,
                        notBefore: new Date(Math.min(Math.max(prev.notBefore.getTime(), want), prev.createdAt.getTime() + 5 * 60000)) });
            }
            jobs = next;
        },
        async bumpDeviceLastPunch(updates) {
            maybeFail("bumpDeviceLastPunch");
            devices = devices.map((d) => {
                const u = updates.filter((x) => x.deviceId === d.id);
                if (!u.length)
                    return d;
                const best = Math.max(d.lastPunchAt?.getTime() ?? 0, ...u.map((x) => x.lastPunchAt.getTime()));
                return { ...d, lastPunchAt: new Date(best) };
            });
        },
        async insertWebhookDelivery(row) {
            maybeFail("insertWebhookDelivery");
            pushDelivery(row);
        },
        async insertMobilePunchDetail(row) {
            maybeFail("insertMobilePunchDetail");
            if (!punchKeys.has(`${row.tenantId}|${row.dedupeKey}`))
                throw new Error("MobilePunchDetail without its RawPunch");
            if (details.some((d) => d.tenantId === row.tenantId && d.dedupeKey === row.dedupeKey))
                throw new Error("duplicate MobilePunchDetail");
            details = [...details, deepFreeze(cloneRow(row))];
        },
        async insertOfflineSyncLog(row) {
            maybeFail("insertOfflineSyncLog");
            if (syncLogs.some((s) => s.tenantId === row.tenantId && s.clientMutationId === row.clientMutationId))
                throw new Error("unique violation OfflineSyncLog(tenantId, clientMutationId)");
            syncLogs = [...syncLogs, deepFreeze(cloneRow(row))];
        },
    };
    const run = async (fn) => {
        const snap = { punches, punchKeys, deliveries, jobs, details, syncLogs, devices };
        try {
            const out = await fn(tx);
            stats.committed++;
            return out;
        }
        catch (e) {
            ({ punches, punchKeys, deliveries, jobs, details, syncLogs, devices } = snap); // roll back
            stats.rolledBack++;
            throw e;
        }
    };
    return {
        async findIntegrationByToken(pathToken) {
            return integrations.find((i) => i.webhookPathToken === pathToken) ?? null;
        },
        async listDevices(tenantId, integrationId) {
            return devices.filter((d) => d.tenantId === tenantId && d.integrationId === integrationId).map(cloneRow);
        },
        async findIdentities(tenantId, ebioCodes) {
            return identities.filter((i) => i.tenantId === tenantId && ebioCodes.includes(i.ebioCode)).map(cloneRow);
        },
        async findOfflineSyncLog(tenantId, clientMutationId) {
            return syncLogs.find((s) => s.tenantId === tenantId && s.clientMutationId === clientMutationId) ?? null;
        },
        transaction(fn) {
            const p = lock.then(() => run(fn));
            lock = p.catch(() => undefined);
            return p;
        },
        async insertWebhookDeliveryStandalone(row) {
            try {
                if (standaloneFails)
                    throw new Error("audit store down");
                pushDelivery(row);
            }
            catch { /* must never throw upward */ }
        },
        rawPunches: () => punches,
        deliveries: () => deliveries,
        recomputeJobs: () => [...jobs.values()].map((j) => ({ ...j })),
        devices: () => devices.map(cloneRow),
        mobilePunchDetails: () => details,
        offlineSyncLogs: () => syncLogs,
        txStats: () => ({ ...stats }),
        addIntegration: (row) => { integrations.push(cloneRow(row)); },
        addDevice: (row) => { devices = [...devices, cloneRow(row)]; },
        addIdentity: (row) => { identities.push(cloneRow(row)); },
        lockDay: (tenantId, employeeId, date) => { locked.add(`${tenantId}|${employeeId}|${date}`); },
        failOn: (method, opts = {}) => {
            failures.set(method, { times: opts.times ?? 1, error: opts.error ?? new Error(`simulated failure in ${method}`) });
        },
        failStandaloneAudit: (on) => { standaloneFails = on; },
    };
}
