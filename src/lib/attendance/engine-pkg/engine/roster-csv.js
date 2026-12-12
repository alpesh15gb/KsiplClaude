/* eslint-disable */
// HR roster CSV upload and export (spec 5.1 "Shift roster": CSV upload; Part C 1.2 roster rows with source CSV).
// Columns: employee code, date (yyyy-mm-dd, dd-mm-yyyy or dd/mm/yyyy), shift code or WO. No CSV library: a small
// RFC 4180 reader (quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF, UTF-8 BOM).
import { isDateLocked } from "./calendar.js";
/** Parse CSV text into records, each with the physical line number (1-based) it starts on. Blank lines (also ",,," rows from spreadsheets) are skipped.
 *  An unterminated quote runs to the end of the text (the caller sees one long last field). */
export function parseCsv(text) {
    const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const out = [];
    let fields = [], field = "", inQuotes = false, line = 1, startLine = 1, sawAny = false;
    const endRecord = () => {
        fields.push(field);
        if (sawAny || fields.some(f => f.trim() !== ""))
            out.push({ line: startLine, fields });
        fields = [];
        field = "";
        sawAny = false;
    };
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (inQuotes) {
            if (c === '"') {
                if (s[i + 1] === '"') {
                    field += '"';
                    i++;
                }
                else
                    inQuotes = false;
            }
            else {
                if (c === "\n")
                    line++;
                field += c;
            }
            continue;
        }
        if (c === '"') {
            inQuotes = true;
            sawAny = true;
        }
        else if (c === ",") {
            fields.push(field);
            field = "";
        }
        else if (c === "\r" || c === "\n") {
            if (c === "\r" && s[i + 1] === "\n")
                i++;
            endRecord();
            line++;
            startLine = line;
        }
        else
            field += c;
    }
    if (field !== "" || fields.length || sawAny)
        endRecord();
    return out;
}
/** Quote a field when it holds a comma, quote, CR or LF, or starts / ends with a space (RFC 4180). */
export function csvField(v) {
    return /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
/** Records -> CSV text with CRLF line ends. */
export function toCsv(records) {
    return records.map(r => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}
// ---------- roster upload ----------
export const WEEKLY_OFF_TOKENS = ["WO", "W/O", "WOFF", "WEEKLY OFF", "WEEKLY_OFF", "OFF"];
const COLUMN_NAMES = {
    employee: /^(emp(loyee)?[\s_.-]*(code|no|number|id)?|code|staff[\s_.-]*(code|id))$/i,
    date: /^(date|day|roster[\s_.-]*date|attendance[\s_.-]*date)$/i,
    shift: /^(shift([\s_.-]*code)?|shift[\s_.-]*\/[\s_.-]*wo|code[\s_.-]*\/[\s_.-]*wo)$/i,
};
/** "yyyy-mm-dd", "dd-mm-yyyy" or "dd/mm/yyyy" (single-digit day / month allowed) -> "yyyy-MM-dd", or null. */
export function parseRosterDate(v) {
    const t = v.trim();
    let y, m, d;
    let x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (x)
        [, y, m, d] = x;
    else if ((x = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)))
        [, d, m, y] = x;
    else
        return null;
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    const dt = new Date(`${iso}T00:00:00Z`);
    return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}
const isWO = (v) => WEEKLY_OFF_TOKENS.includes(v.trim().toUpperCase().replace(/\s+/g, " "));
/**
 * Read an HR roster CSV into ShiftAssignment rows (source CSV). The first record is a header when none of its cells is a
 * date and it names a known column (or its second cell has no digits); header names then pick the columns (any order), else columns are positional.
 * Every problem is reported with its line; rows with errors are left out, the rest are returned. ok = no errors.
 * Identical repeated rows are a warning (kept once); conflicting repeats are an error on the later line.
 */
export function parseRosterCsv(text, ctx) {
    const records = parseCsv(text);
    const res = { ok: false, rows: [], errors: [], warnings: [], headerDetected: false, recordCount: 0 };
    if (!records.length) {
        res.errors.push({ line: 1, code: "EMPTY_FILE", message: "The file has no rows" });
        return res;
    }
    let col = { employee: 0, date: 1, shift: 2 };
    const first = records[0].fields.map(f => f.trim());
    const looksLikeHeader = !first.some(f => parseRosterDate(f) !== null)
        && (first.some(f => Object.values(COLUMN_NAMES).some(re => re.test(f))) || !/\d/.test(first[1] ?? ""));
    if (looksLikeHeader) {
        res.headerDetected = true;
        const found = {};
        first.forEach((name, i) => {
            for (const k of ["date", "shift", "employee"])
                if (found[k] === undefined && COLUMN_NAMES[k].test(name)) {
                    found[k] = i;
                    break;
                }
        });
        if (found.employee !== undefined && found.date !== undefined && found.shift !== undefined)
            col = found;
        else
            res.warnings.push({ line: records[0].line, code: "UNKNOWN_HEADER",
                message: "Header names not recognised; reading columns as employee code, date, shift code" });
    }
    const data = res.headerDetected ? records.slice(1) : records;
    res.recordCount = data.length;
    if (!data.length) {
        res.errors.push({ line: records[0].line, code: "EMPTY_FILE", message: "The file has a header but no rows" });
        return res;
    }
    const empByCode = new Map(ctx.employees.map(e => [e.code.trim().toUpperCase(), e.id]));
    const shiftByCode = new Map(ctx.shifts.map(s => [s.code.trim().toUpperCase(), s]));
    const allowed = ctx.allowedEmployeeIds ? new Set(ctx.allowedEmployeeIds) : null;
    const woShift = shiftByCode.get("WO");
    if (woShift)
        res.warnings.push({ line: records[0].line, code: "UNKNOWN_SHIFT", column: "shift", value: "WO",
            message: `A shift has code WO; "WO" in this file is read as a weekly off, not ${woShift.name}` });
    const seen = new Map();
    const need = Math.max(col.employee, col.date, col.shift) + 1;
    for (const rec of data) {
        const errs = [];
        const e = (code, message, column, value) => errs.push({ line: rec.line, code, column, value, message });
        if (rec.fields.length < need) {
            e("MISSING_COLUMNS", `Expected ${need} columns (employee code, date, shift code or WO), found ${rec.fields.length}`);
            res.errors.push(...errs);
            continue;
        }
        const code = rec.fields[col.employee].trim(), dateRaw = rec.fields[col.date].trim(), shiftRaw = rec.fields[col.shift].trim();
        let employeeId, date = null, shift, off = false;
        if (!code)
            e("MISSING_VALUE", "Employee code is empty", "employee");
        else if (!(employeeId = empByCode.get(code.toUpperCase())))
            e("UNKNOWN_EMPLOYEE", `No employee with code ${code}`, "employee", code);
        else if (allowed && !allowed.has(employeeId))
            e("NOT_IN_TEAM", `${code} is not in your team`, "employee", code);
        if (!dateRaw)
            e("MISSING_VALUE", "Date is empty", "date");
        else if (!(date = parseRosterDate(dateRaw)))
            e("BAD_DATE", `${dateRaw} is not a date (use yyyy-mm-dd or dd-mm-yyyy)`, "date", dateRaw);
        else if ((ctx.from && date < ctx.from) || (ctx.to && date > ctx.to))
            e("OUT_OF_RANGE", `${date} is outside ${ctx.from ?? "…"} to ${ctx.to ?? "…"}`, "date", dateRaw);
        else if (isDateLocked(date, ctx.locks) || (employeeId && ctx.lockedDays?.has(`${employeeId}|${date}`)))
            e("LOCKED_DATE", `${date} is in a locked attendance period`, "date", dateRaw);
        if (!shiftRaw)
            e("MISSING_VALUE", "Shift code is empty (use WO for a weekly off)", "shift");
        else if (isWO(shiftRaw))
            off = true;
        else if (!(shift = shiftByCode.get(shiftRaw.toUpperCase())))
            e("UNKNOWN_SHIFT", `No shift with code ${shiftRaw}`, "shift", shiftRaw);
        else if (!shift.isActive)
            e("INACTIVE_SHIFT", `Shift ${shift.code} is inactive and cannot be assigned`, "shift", shiftRaw);
        if (!errs.length && employeeId && date) {
            const row = { employeeId, date, shiftId: off ? null : shift.id, isWeeklyOff: off, source: "CSV" };
            const k = `${employeeId}|${date}`, prev = seen.get(k);
            if (prev) {
                if (prev.row.shiftId === row.shiftId && prev.row.isWeeklyOff === row.isWeeklyOff)
                    res.warnings.push({ line: rec.line, code: "DUPLICATE_IN_FILE", message: `Same as line ${prev.line}; kept once` });
                else
                    e("DUPLICATE_IN_FILE", `${code} on ${date} is already given on line ${prev.line} with a different shift`, "date", dateRaw);
            }
            else {
                seen.set(k, { line: rec.line, row });
                res.rows.push(row);
            }
        }
        res.errors.push(...errs);
    }
    res.ok = res.errors.length === 0;
    return res;
}
/** Roster rows -> CSV (employee_code, date, shift_code; WO for weekly off), sorted by employee code then date.
 *  parseRosterCsv reads it back unchanged. */
export function rosterToCsv(rows, opts = {}) {
    const ec = new Map((opts.employees ?? []).map(e => [e.id, e.code]));
    const sc = new Map((opts.shifts ?? []).map(s => [s.id, s.code]));
    const fmt = (d) => opts.dateFormat === "dd-mm-yyyy" ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : d;
    const body = rows
        .map(r => ({ code: ec.get(r.employeeId) ?? r.employeeId, date: r.date, shift: r.isWeeklyOff || !r.shiftId ? "WO" : sc.get(r.shiftId) ?? r.shiftId }))
        .sort((a, b) => a.code.localeCompare(b.code) || a.date.localeCompare(b.date))
        .map(r => [r.code, fmt(r.date), r.shift]);
    return toCsv(opts.header === false ? body : [["employee_code", "date", "shift_code"], ...body]);
}
