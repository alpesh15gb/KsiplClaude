/* eslint-disable */
// eBioServer webhook codec: password padding, AES-256-CBC (zero IV, PKCS7), tolerant JSON, record normalisation.
// Design: attendance-integration.md Part A 1.2-1.5, Part B 1.2-1.3 and sketch 2a. Node built-ins only.
import { createCipheriv, createDecipheriv } from "node:crypto";
import { parseLocal } from "../time.js";
/** Right-pads the webhook password with "1" to 32 chars (essl1234 -> essl1234111111111111111111111111). Part A 1.4. */
export function padPassword(pw) {
    if (!/^[\x20-\x7e]{1,32}$/.test(pw))
        throw new Error("eBioServer webhook password must be 1-32 printable ASCII chars");
    return pw.padEnd(32, "1");
}
const keyOf = (password) => Buffer.from(padPassword(password), "ascii");
/** AES-256-CBC, key = padded password as raw bytes, IV = 16 zero bytes, PKCS7. Whitespace in the base64 is ignored. Part A 1.4. */
export function decryptEbioPayload(base64, password) {
    const key = keyOf(password);
    const clean = base64.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean))
        throw new Error("ciphertext is not base64");
    const ct = Buffer.from(clean, "base64");
    if (ct.length === 0 || ct.length % 16 !== 0)
        throw new Error("ciphertext length not a multiple of 16");
    const d = createDecipheriv("aes-256-cbc", key, Buffer.alloc(16, 0)); // PKCS7 unpadding is the default
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
/** Same scheme in reverse. For tests and the device simulator only; the HRMS never encrypts webhook bodies. */
export function encryptEbioPayload(plaintext, password) {
    const c = createCipheriv("aes-256-cbc", keyOf(password), Buffer.alloc(16, 0));
    return Buffer.concat([c.update(Buffer.from(plaintext, "utf8")), c.final()]).toString("base64");
}
/**
 * Repairs seen in the vendor sample (Part A 1.5): BOM, curly double quotes, raw CR/LF/TAB inside strings
 * (each run becomes one space), trailing commas before } or ].
 */
export function repairJsonText(text) {
    const s = text.replace(/^﻿/, "").trim().replace(/[“”„‟″]/g, '"');
    let out = "";
    let inStr = false;
    let esc = false;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (inStr) {
            if (esc) {
                out += c;
                esc = false;
                continue;
            }
            if (c === "\\") {
                out += c;
                esc = true;
                continue;
            }
            if (c === '"') {
                inStr = false;
                out += c;
                continue;
            }
            if (c === "\r" || c === "\n" || c === "\t") {
                if (!out.endsWith(" "))
                    out += " ";
                continue;
            }
            out += c;
        }
        else {
            if (c === '"') {
                inStr = true;
                out += c;
                continue;
            }
            if (c === ",") {
                let j = i + 1;
                while (j < s.length && /\s/.test(s[j]))
                    j++;
                if (s[j] === "}" || s[j] === "]")
                    continue; // trailing comma
            }
            out += c;
        }
    }
    return out;
}
/** Splits `{...}{...}` / `[..] {..}` into top-level JSON texts (string-aware), or null if it is not such a sequence. */
function splitConcatenated(s) {
    const parts = [];
    let depth = 0, inStr = false, esc = false, start = -1;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (inStr) {
            if (esc)
                esc = false;
            else if (c === "\\")
                esc = true;
            else if (c === '"')
                inStr = false;
            continue;
        }
        if (c === '"') {
            inStr = true;
            continue;
        }
        if (c === "{" || c === "[") {
            if (depth === 0)
                start = i;
            depth++;
            continue;
        }
        if (c === "}" || c === "]") {
            depth--;
            if (depth < 0)
                return null;
            if (depth === 0) {
                parts.push(s.slice(start, i + 1));
                start = -1;
            }
            continue;
        }
        if (depth === 0 && !/[\s,]/.test(c))
            return null;
    }
    return depth === 0 && parts.length > 1 ? parts : null;
}
/** JSON.parse, then the repairs, then concatenated top-level values (returned as an array). Throws if all fail. */
export function parseTolerantJson(text) {
    try {
        return JSON.parse(text);
    }
    catch { /* repair below */ }
    const fixed = repairJsonText(text);
    try {
        return JSON.parse(fixed);
    }
    catch (e) {
        const parts = splitConcatenated(fixed);
        if (!parts)
            throw e;
        return parts.map((p) => JSON.parse(p));
    }
}
const dataOf = (o) => {
    if (!o || typeof o !== "object" || Array.isArray(o))
        return undefined;
    const r = o;
    const k = Object.keys(r).find((x) => x.trim().toLowerCase() === "data");
    return k === undefined ? undefined : r[k];
};
/**
 * Classifies a parsed webhook body (Part A 1.2 / Part B 1.3 step 2). Encrypted shapes: {"data":"<b64>"},
 * {"data":["<b64>",...]}, [{"data":"<b64>"},...] (also from concatenated objects). Anything else is plain.
 * Throws on a body mixing encrypted and plain items.
 */
export function classifyBody(parsed) {
    const d = dataOf(parsed);
    if (typeof d === "string")
        return { encrypted: true, blobs: [d] };
    if (Array.isArray(d) && d.length && d.every((x) => typeof x === "string"))
        return { encrypted: true, blobs: d };
    if (Array.isArray(parsed) && parsed.length) {
        const enc = parsed.map((x) => typeof dataOf(x) === "string");
        if (enc.every(Boolean))
            return { encrypted: true, blobs: parsed.map((x) => dataOf(x)) };
        if (enc.some(Boolean))
            throw new Error("body mixes encrypted and plain items");
    }
    return { encrypted: false, value: parsed };
}
/**
 * Flattens every plain batch shape into records: a record, an array of records, {"data": record | [...]},
 * nested arrays. A {"data": "<base64>"} string is not handled here (decrypt first, classifyBody). Part A 1.2.
 */
export function toRecords(parsed) {
    if (Array.isArray(parsed))
        return parsed.flatMap(toRecords);
    if (parsed && typeof parsed === "object") {
        const data = dataOf(parsed);
        if (data && typeof data === "object")
            return toRecords(data);
        if (typeof data === "string")
            throw new Error("encrypted item where a plain record was expected");
        return [parsed];
    }
    throw new Error("payload is not an object or array");
}
function rawValue(o, name) {
    const k = Object.keys(o).find((x) => x.trim().toLowerCase() === name.toLowerCase());
    if (k === undefined || o[k] === null || o[k] === undefined)
        return undefined;
    return String(o[k]);
}
/** Case-insensitive field, whitespace runs collapsed to one space, trimmed; "" = absent. Part B 1.3 step 3. */
function pick(o, name) {
    const v = rawValue(o, name)?.replace(/\s+/g, " ").trim();
    return v ? v : undefined;
}
/**
 * One webhook / API record -> EbioRecord, or an error for that record alone (Part A 1.3/1.5, Part B 1.3 step 3).
 * EmployeeCode is kept exact (outer whitespace trimmed only; case and leading zeros kept). LogDate must be a real
 * time (canonical via parseLocal). Serial and Direction upper-cased; other values whitespace-collapsed.
 */
export function normalizeRecord(o) {
    if (!o || typeof o !== "object" || Array.isArray(o))
        return { error: "record is not an object", raw: {} };
    const employeeCode = rawValue(o, "EmployeeCode")?.trim();
    if (!employeeCode)
        return { error: "missing EmployeeCode", raw: o };
    const logDate = parseLocal(pick(o, "LogDate") ?? "");
    if (!logDate)
        return { error: `missing or bad LogDate for ${employeeCode}`, raw: o };
    const rec = { employeeCode, logDate, raw: o };
    const dl = parseLocal(pick(o, "DownloadDate") ?? "");
    if (dl)
        rec.downloadDate = dl;
    const set = (k, v) => { if (v !== undefined)
        rec[k] = v; };
    set("deviceName", pick(o, "DeviceName"));
    set("serialNumber", pick(o, "SerialNumber")?.toUpperCase());
    set("direction", pick(o, "Direction")?.toUpperCase());
    set("deviceDirection", pick(o, "DeviceDirection"));
    set("workCode", pick(o, "WorkCode"));
    set("verificationType", pick(o, "VerificationType"));
    set("gps", pick(o, "GPS"));
    return rec;
}
export const isNormalizeError = (r) => "error" in r;
/** Garbled-plaintext check for decrypted records: U+FFFD or C0 controls other than CR, LF, TAB (CBC is malleable, Part B 1.2). */
export function looksTampered(r) {
    const bad = /[�\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
    const walk = (v) => typeof v === "string" ? bad.test(v)
        : Array.isArray(v) ? v.some(walk)
            : v && typeof v === "object" ? Object.entries(v).some(([k, x]) => bad.test(k) || walk(x))
                : false;
    return walk(r);
}
/** "lat,lng" (also "0, 0") -> numbers; "0,0", unparsable or out-of-range values = no fix (null). Part A 1.3. */
export function parseGps(gps) {
    if (!gps)
        return null;
    const parts = gps.split(",").map((x) => x.trim());
    if (parts.length !== 2 || parts.some((x) => x === ""))
        return null;
    const [lat, lng] = parts.map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng))
        return null;
    if (lat === 0 && lng === 0)
        return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180)
        return null;
    return { lat, lng };
}
