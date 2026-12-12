/* eslint-disable */
const ck = (k) => [k.tenantId, k.integrationId, k.locationCode ?? "", k.kind].join("|");
export class MemorySyncStore {
    constructor() {
        this.integrations = [];
        this.cursors = new Map();
        this.runLogs = [];
        this.locations = [];
        this.devices = [];
        this.alerts = [];
        this.identities = [];
        this.seq = 0;
    }
    async listIntegrations(tenantId) {
        return this.integrations.filter((i) => i.isActive && (!tenantId || i.tenantId === tenantId));
    }
    async getCursor(key) {
        const c = this.cursors.get(ck(key));
        return c ? { ...c } : null;
    }
    async saveCursor(row) { this.cursors.set(ck(row), { ...row }); }
    cursor(key) { return this.cursors.get(ck(key)) ?? null; }
    async appendRunLog(row) { this.runLogs.push(row); }
    async listLocations(tenantId, integrationId) {
        return this.locations.filter((l) => l.tenantId === tenantId && l.integrationId === integrationId);
    }
    async upsertLocations(rows) {
        for (const r of rows) {
            const ex = this.locations.find((l) => l.tenantId === r.tenantId && l.integrationId === r.integrationId && l.code === r.code);
            if (ex) {
                if (r.description)
                    ex.description = r.description;
            }
            else
                this.locations.push({ ...r, id: r.id ?? `loc${++this.seq}` });
        }
    }
    async upsertDevices(tenantId, integrationId, list) {
        const out = { created: [], updated: [], moved: [] };
        for (const e of list) {
            const serial = e.serialNumber.toUpperCase();
            const loc = this.locations.find((l) => l.tenantId === tenantId && l.integrationId === integrationId && l.code === e.locationCode);
            const ex = this.devices.find((d) => d.tenantId === tenantId && d.serialNumber === serial);
            if (!ex) {
                this.devices.push({ id: `dev${++this.seq}`, tenantId, integrationId, serialNumber: serial, name: e.name, locationId: loc?.id ?? null,
                    locationCode: e.locationCode, timezone: e.timezone, isAttendanceDevice: e.isAttendanceDevice ?? true, lastPingAt: null,
                    lastPunchAt: null, offlineSince: null, offlineAlertedAt: null, status: "UNKNOWN" });
                out.created.push(serial);
                continue;
            }
            if (ex.integrationId !== integrationId) {
                out.moved.push({ serial, fromIntegrationId: ex.integrationId });
                ex.integrationId = integrationId;
            }
            Object.assign(ex, { name: e.name, locationId: loc?.id ?? null, locationCode: e.locationCode,
                isAttendanceDevice: e.isAttendanceDevice ?? ex.isAttendanceDevice });
            out.updated.push(serial);
        }
        return out;
    }
    async listDevices(tenantId, integrationId) {
        return this.devices.filter((d) => d.tenantId === tenantId && d.integrationId === integrationId && d.status !== "RETIRED").map((d) => ({ ...d }));
    }
    async updateDeviceHealth(_tenantId, updates) {
        for (const u of updates) {
            const d = this.devices.find((x) => x.id === u.deviceId);
            if (!d)
                continue;
            d.status = u.status;
            d.offlineSince = u.offlineSince;
            d.offlineAlertedAt = u.offlineAlertedAt;
            if (u.lastPingAt !== undefined)
                d.lastPingAt = u.lastPingAt;
        }
    }
    async activeEmployeeCodes(tenantId, date, integrationId) {
        return this.identities.filter((i) => i.tenantId === tenantId && i.validFrom <= date && (i.validTo === null || i.validTo >= date)
            && (!integrationId || !i.integrationId || i.integrationId === integrationId)).map(({ employeeId, ebioCode }) => ({ employeeId, ebioCode }));
    }
    async raiseAlert(a) { this.alerts.push(a); }
}
