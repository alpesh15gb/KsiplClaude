/* eslint-disable */
// Employee ID (HRMS employeeCode) vs machine ID (the user ID enrolled on the eBioServer device). Client decision
// Dec 2026: at some sites they differ, so each employee carries both and biometric punches map by machine ID through
// EmployeeBiometricIdentity (ebioCode = machine ID; Part B 1.5, spec 4.x "biometric code"). Pure; the adapter loads
// rows and writes the planned changes in one transaction.
import { addDays, datePart } from "../time.js";
import { identityCovers } from "./mapping.js";
/** Device codes are compared exactly; only surrounding whitespace is dropped (codec trims EmployeeCode too). */
export const normalizeMachineId = (s) => (s ?? "").trim();
const overlaps = (a, b) => (a.validTo === null || a.validTo >= b.validFrom) && (b.validTo === null || b.validTo >= a.validFrom);
/** Rows of one machine ID held by two employees on overlapping dates (the Postgres exclusion constraint). */
export function findMachineIdOverlaps(identities) {
    const out = [];
    for (let i = 0; i < identities.length; i++)
        for (let j = i + 1; j < identities.length; j++) {
            const a = identities[i], b = identities[j];
            if (a.ebioCode !== b.ebioCode || a.employeeId === b.employeeId || !overlaps(a, b))
                continue;
            const from = a.validFrom > b.validFrom ? a.validFrom : b.validFrom;
            const to = a.validTo === null ? b.validTo : b.validTo === null ? a.validTo : a.validTo < b.validTo ? a.validTo : b.validTo;
            out.push({ kind: "OVERLAP", machineId: a.ebioCode, employeeIds: [a.employeeId, b.employeeId], from, to });
        }
    return out;
}
/**
 * EmployeeBiometricIdentity rows from employee master data. History rows are taken as given; a current machineId
 * not already open in the history gets an open row from the day after the history ends (or the joining date).
 * Employees without a machine ID are listed (or use employeeCode when machineIdDefaultsToEmployeeCode is on).
 */
export function identitiesFromEmployees(employees, opts) {
    const identities = [];
    const issues = [];
    for (const e of employees) {
        const rows = [];
        const hist = [...(e.machineIdHistory ?? [])]
            .map((h) => ({ ...h, machineId: normalizeMachineId(h.machineId) }))
            .sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
        let bad = false;
        for (let i = 0; i < hist.length; i++) {
            const h = hist[i];
            if (!h.machineId || (h.validTo !== null && h.validTo < h.validFrom)
                || (i > 0 && (hist[i - 1].validTo === null || hist[i - 1].validTo >= h.validFrom))) {
                issues.push({ kind: "BAD_HISTORY", employeeId: e.employeeId,
                    message: `Machine ID history of ${e.employeeCode} has an empty code or overlapping dates near ${h.validFrom}.` });
                bad = true;
                break;
            }
            rows.push({ tenantId: opts.tenantId, employeeId: e.employeeId, ebioCode: h.machineId, validFrom: h.validFrom, validTo: h.validTo });
        }
        if (bad)
            continue;
        let current = normalizeMachineId(e.machineId);
        if (!current && !hist.length) {
            if (opts.machineIdDefaultsToEmployeeCode && normalizeMachineId(e.employeeCode))
                current = normalizeMachineId(e.employeeCode);
            else {
                issues.push({ kind: "NO_MACHINE_ID", employeeId: e.employeeId, employeeCode: e.employeeCode });
                continue;
            }
        }
        if (current) {
            const open = rows.find((r) => r.validTo === null);
            if (open && open.ebioCode !== current) {
                issues.push({ kind: "BAD_HISTORY", employeeId: e.employeeId,
                    message: `Current machine ID ${current} of ${e.employeeCode} differs from the open history row ${open.ebioCode}.` });
                continue;
            }
            if (!open) {
                const last = rows[rows.length - 1];
                rows.push({ tenantId: opts.tenantId, employeeId: e.employeeId, ebioCode: current,
                    validFrom: last ? addDays(last.validTo, 1) : e.dateOfJoining, validTo: null });
            }
        }
        identities.push(...rows);
    }
    issues.push(...findMachineIdOverlaps(identities));
    return { identities, issues };
}
/**
 * Plan "Change machine ID from <date>": the employee's row covering validFrom is closed the day before, a new open
 * row starts on validFrom. Refused when another employee holds the code on any date from validFrom on.
 */
export function validateMachineIdChange(args) {
    const code = normalizeMachineId(args.newMachineId);
    const { employeeId, validFrom } = args;
    if (!code)
        return { ok: false, reason: "EMPTY_MACHINE_ID", message: "Enter the machine ID enrolled on the device." };
    const mine = args.identities.filter((i) => i.employeeId === employeeId);
    const covering = mine.find((i) => identityCovers(i, validFrom)) ?? null;
    if (covering?.ebioCode === code)
        return { ok: false, reason: "SAME_AS_CURRENT", message: `Machine ID ${code} is already in use for this employee on ${validFrom}.` };
    if (covering && covering.validFrom >= validFrom)
        return { ok: false, reason: "NOT_AFTER_CURRENT_START", blocking: covering,
            message: `The change must start after ${covering.validFrom}, when machine ID ${covering.ebioCode} started; to fix a wrong code, edit that mapping instead.` };
    const later = mine.find((i) => i.validFrom > validFrom);
    if (later)
        return { ok: false, reason: "EMPLOYEE_HAS_LATER_MAPPING", blocking: later,
            message: `This employee already has machine ID ${later.ebioCode} from ${later.validFrom}; change that one instead.` };
    const taken = args.identities.find((i) => i.ebioCode === code && i.employeeId !== employeeId
        && overlaps(i, { validFrom, validTo: null }));
    if (taken)
        return { ok: false, reason: "MACHINE_ID_TAKEN", blocking: taken,
            message: `Machine ID ${code} belongs to another employee from ${taken.validFrom}${taken.validTo ? ` to ${taken.validTo}` : ""}.` };
    return {
        ok: true,
        close: covering ? { ...covering, newValidTo: addDays(validFrom, -1) } : null,
        open: { tenantId: args.tenantId, employeeId, ebioCode: code, validFrom, validTo: null },
        recomputeFrom: addDays(validFrom, -1), // a morning punch may close the previous night shift
    };
}
const stripZeros = (s) => (/^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : null);
/**
 * HR's unmapped-punch queue: biometric punches whose machine ID has no identity on the punch date, grouped by
 * machine ID, newest first. Suggestions (exact employeeCode, or the same number ignoring leading zeros) are hints
 * only and never map anything.
 */
export function unmappedPunchQueue(rawPunches, identities, employees = []) {
    const groups = new Map();
    for (const p of rawPunches) {
        if (!p.ebioCode || p.isIllegal || p.source === "MOBILE")
            continue;
        const d = datePart(p.punchLocal);
        if (identities.some((i) => i.ebioCode === p.ebioCode && identityCovers(i, d)))
            continue;
        const g = groups.get(p.ebioCode) ?? [];
        g.push(p);
        groups.set(p.ebioCode, g);
    }
    const items = [];
    for (const [machineId, ps] of groups) {
        const times = ps.map((p) => p.punchLocal).sort();
        const lastDate = datePart(times[times.length - 1]);
        const devices = [...new Set(ps.flatMap((p) => { const n = p.deviceName ?? p.deviceSerial; return n ? [n] : []; }))].sort();
        const num = stripZeros(machineId);
        const suggestions = [];
        for (const e of employees) {
            const code = normalizeMachineId(e.employeeCode);
            const match = code === machineId ? "EXACT_EMPLOYEE_CODE"
                : num !== null && stripZeros(code) === num ? "SAME_NUMBER_IGNORING_LEADING_ZEROS" : null;
            if (!match)
                continue;
            const cur = identities.find((i) => i.employeeId === e.employeeId && identityCovers(i, lastDate));
            suggestions.push({ employeeId: e.employeeId, employeeCode: e.employeeCode, ...(e.name ? { name: e.name } : {}), match,
                label: match === "EXACT_EMPLOYEE_CODE" ? "Suggested: same employee code" : "Suggested: same number without leading zeros",
                currentMachineId: cur?.ebioCode ?? null });
        }
        suggestions.sort((a, b) => (a.match === b.match ? (a.employeeCode < b.employeeCode ? -1 : 1) : a.match === "EXACT_EMPLOYEE_CODE" ? -1 : 1));
        items.push({ machineId, firstSeen: times[0], lastSeen: times[times.length - 1], count: ps.length,
            dates: [...new Set(times.map(datePart))], deviceNames: devices, suggestions });
    }
    return items.sort((a, b) => (a.lastSeen !== b.lastSeen ? (a.lastSeen < b.lastSeen ? 1 : -1) : a.machineId < b.machineId ? -1 : 1));
}
