/* eslint-disable */
// Transport helpers for the webhook (Part B 1.1): trusted-hop client IP, IP / CIDR allowlist, constant-time compare.
import { createHash, timingSafeEqual } from "node:crypto";
function header(h, name) {
    if (typeof h.get === "function")
        return h.get(name);
    const rec = h;
    const k = Object.keys(rec).find((x) => x.toLowerCase() === name.toLowerCase());
    const v = k === undefined ? undefined : rec[k];
    return v === undefined ? null : Array.isArray(v) ? v.join(", ") : v;
}
/** Strips brackets, ports and zone ids; "::ffff:1.2.3.4" -> "1.2.3.4". Returns null for anything not an IP. */
export function normalizeIp(raw) {
    let s = raw.trim();
    const br = s.match(/^\[([^\]]+)\](?::\d+)?$/);
    if (br)
        s = br[1];
    else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(s))
        s = s.replace(/:\d+$/, "");
    s = s.replace(/%.*$/, "");
    const mapped = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mapped)
        s = mapped[1];
    if (parseIpv4(s) !== null)
        return s;
    const v6 = parseIpv6(s);
    return v6 === null ? null : formatIpv6(v6);
}
/**
 * Client IP from X-Forwarded-For with `trustedProxyHops` proxies of ours in front (each appends the address it saw).
 * The client is the entry `hops` from the right; anything further left is client-supplied and ignored.
 * hops = 0 (or no header) returns X-Real-IP if present, else null (Request objects carry no socket address).
 */
export function clientIp(headers, trustedProxyHops = 1) {
    const xff = header(headers, "x-forwarded-for");
    if (trustedProxyHops > 0 && xff) {
        const ips = xff.split(",").map((x) => x.trim()).filter(Boolean);
        if (ips.length)
            return normalizeIp(ips[Math.max(0, ips.length - trustedProxyHops)]);
    }
    const real = header(headers, "x-real-ip");
    return real ? normalizeIp(real) : null;
}
function parseIpv4(s) {
    const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m)
        return null;
    const o = m.slice(1).map(Number);
    if (o.some((x) => x > 255))
        return null;
    return ((o[0] << 24) >>> 0) + (o[1] << 16) + (o[2] << 8) + o[3];
}
function parseIpv6(s) {
    if (!/^[0-9a-f:.]+$/i.test(s) || !s.includes(":"))
        return null;
    let tail = [];
    const v4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (v4) {
        const n = parseIpv4(v4[2]);
        if (n === null)
            return null;
        s = v4[1] + "0:0";
        tail = [(n >>> 16) & 0xffff, n & 0xffff];
    }
    const halves = s.split("::");
    if (halves.length > 2)
        return null;
    const part = (x) => (x === "" ? [] : x.split(":"));
    const head = part(halves[0]);
    const rest = halves.length === 2 ? part(halves[1]) : [];
    if (halves.length === 1 && head.length !== 8)
        return null;
    if (halves.length === 2 && head.length + rest.length > 7)
        return null;
    const groups = [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest];
    if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g)))
        return null;
    const nums = groups.map((g) => parseInt(g, 16));
    if (tail.length) {
        nums[6] = tail[0];
        nums[7] = tail[1];
    }
    return nums.reduce((acc, g) => (acc << 16n) + BigInt(g), 0n);
}
function formatIpv6(n) {
    const g = [];
    for (let i = 7; i >= 0; i--)
        g.push(((n >> BigInt(i * 16)) & 0xffffn).toString(16));
    return g.join(":");
}
/** True when `ip` matches an entry: exact IPv4 / IPv6 (any notation) or a CIDR (IPv4 or IPv6). Null ip never matches. */
export function ipAllowed(ip, list) {
    if (!ip)
        return false;
    const n = normalizeIp(ip);
    if (!n)
        return false;
    const a4 = parseIpv4(n);
    const a6 = a4 === null ? parseIpv6(n) : null;
    for (const raw of list) {
        const [addr, bitsStr, extra] = raw.trim().split("/");
        if (extra !== undefined)
            continue;
        const e = normalizeIp(addr);
        if (!e)
            continue;
        const e4 = parseIpv4(e);
        if (e4 !== null && a4 !== null) {
            const bits = bitsStr === undefined ? 32 : Number(bitsStr);
            if (!Number.isInteger(bits) || bits < 0 || bits > 32)
                continue;
            const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
            if (((a4 & mask) >>> 0) === ((e4 & mask) >>> 0))
                return true;
            continue;
        }
        const e6 = e4 === null ? parseIpv6(e) : null;
        if (e6 !== null && a6 !== null) {
            const bits = bitsStr === undefined ? 128 : Number(bitsStr);
            if (!Number.isInteger(bits) || bits < 0 || bits > 128)
                continue;
            const mask = bits === 0 ? 0n : ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - bits)) - 1n);
            if ((a6 & mask) === (e6 & mask))
                return true;
        }
    }
    return false;
}
/** Constant-time string equality (hashes first, so unequal lengths leak nothing either). */
export function safeEqual(a, b) {
    const ha = createHash("sha256").update(a, "utf8").digest();
    const hb = createHash("sha256").update(b, "utf8").digest();
    return timingSafeEqual(ha, hb);
}
