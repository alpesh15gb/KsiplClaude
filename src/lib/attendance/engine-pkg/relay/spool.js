/* eslint-disable */
// Durable spool for the on-prem relay agent (attendance-integration.md Part A 6.2 (c), 6.3). Everything the relay
// must deliver (webhook bodies, SOAP punch batches, device lists, pings) is written here first and removed only
// after the cloud acknowledges it: at-least-once, ordered by seq, survives restarts. Punches are never dropped:
// over the soft limit the spool warns (oldest item first); at the optional hard limit append() throws, so the
// webhook answers 500 (eBioServer keeps the punch) and SOAP jobs stop pulling (the server keeps the logs).
import { promises as fsp } from "node:fs";
import { join } from "node:path";
export class SpoolFullError extends Error {
    constructor(stats) {
        super(`relay spool is full (${stats.count} items, ${stats.bytes} bytes); refusing new items`);
        this.stats = stats;
    }
}
const DEFAULT_SOFT = 512 * 1024 * 1024;
const TAG_RX = /^[a-z0-9-]{1,24}$/;
const KINDS = ["webhook", "punches", "devices", "pings"];
function checkTag(kind, tag) {
    const t = tag ?? kind;
    if (!TAG_RX.test(t))
        throw new Error(`bad spool tag ${t}`);
    if (!KINDS.includes(kind))
        throw new Error(`bad spool kind ${kind}`);
    return t;
}
/** Shared bookkeeping: index, limits, warnings, serialised writes. */
class BaseSpool {
    constructor(limits, now) {
        this.limits = limits;
        this.now = now;
        this.index = [];
        this.state = {};
        this.lastSeq = 0;
        this.quarantinedCount = 0;
        this.chain = Promise.resolve();
        this.warnedAt = 0;
    }
    serial(fn) {
        const p = this.chain.then(fn, fn);
        this.chain = p.catch(() => undefined);
        return p;
    }
    stats() {
        return { count: this.index.length, bytes: this.index.reduce((n, h) => n + h.bytes, 0), oldest: this.index[0] ?? null,
            quarantined: this.quarantinedCount };
    }
    warn(type, message) {
        this.limits.onWarning?.({ type, message, stats: this.stats() });
    }
    pending() { return this.index.map((h) => ({ ...h })); }
    hasPending(tag) { return this.index.some((h) => h.tag === tag); }
    getState(key) { return this.state[key] ?? null; }
    append(kind, body, opts = {}) {
        const tag = checkTag(kind, opts.tag);
        return this.serial(async () => {
            const st = this.stats();
            if (this.limits.hardMaxBytes !== undefined && st.bytes >= this.limits.hardMaxBytes)
                throw new SpoolFullError(st);
            const seq = this.lastSeq + 1;
            const createdAt = this.now().toISOString();
            const text = JSON.stringify({ seq, kind, tag, createdAt, body, meta: opts.meta ?? {} });
            const bytes = Buffer.byteLength(text, "utf8");
            await this.persistItem(seq, kind, tag, text);
            this.lastSeq = seq;
            const h = { seq, kind, tag, bytes, createdAt };
            this.index.push(h);
            const soft = this.limits.softMaxBytes ?? DEFAULT_SOFT;
            const t = this.now().getTime();
            if (st.bytes + bytes > soft && t - this.warnedAt > 60000) {
                this.warnedAt = t;
                const o = this.index[0];
                this.warn("over_soft_limit", `relay spool over ${soft} bytes; oldest pending item seq ${o.seq} (${o.tag}) from ${o.createdAt}. Nothing is dropped; check the cloud link.`);
            }
            return { ...h };
        });
    }
    async peek(limit = 1) {
        const out = [];
        for (const h of this.index.slice(0, Math.max(1, limit))) {
            const item = await this.readItem(h);
            if (item)
                out.push(item);
        }
        return out;
    }
    ack(seq) {
        return this.serial(async () => {
            const i = this.index.findIndex((h) => h.seq === seq);
            if (i < 0)
                return;
            await this.removeItem(this.index[i]);
            this.index.splice(i, 1);
        });
    }
    quarantine(seq, reason) {
        return this.serial(async () => {
            const i = this.index.findIndex((h) => h.seq === seq);
            if (i < 0)
                return;
            const h = this.index[i];
            await this.moveToQuarantine(h, reason);
            this.index.splice(i, 1);
            this.quarantinedCount++;
            this.warn("quarantined", `spool item seq ${seq} (${h.tag}) set aside: ${reason}`);
        });
    }
    setState(key, value) {
        return this.serial(async () => {
            const next = { ...this.state };
            if (value === null)
                delete next[key];
            else
                next[key] = value;
            await this.persistState(next);
            this.state = next;
        });
    }
    async close() { await this.serial(async () => undefined); }
}
export const emptyMemorySpoolData = () => ({ items: new Map(), lastSeq: 0, state: {}, quarantined: [] });
class MemorySpool extends BaseSpool {
    constructor(data, limits, now) {
        super(limits, now);
        this.data = data;
        this.lastSeq = data.lastSeq;
        this.state = { ...data.state };
        this.quarantinedCount = data.quarantined.length;
        for (const [seq, text] of [...data.items].sort((a, b) => a[0] - b[0])) {
            const o = JSON.parse(text);
            this.index.push({ seq, kind: o.kind, tag: o.tag, bytes: Buffer.byteLength(text, "utf8"), createdAt: o.createdAt });
            this.lastSeq = Math.max(this.lastSeq, seq);
        }
    }
    async persistItem(seq, _k, _t, text) {
        this.data.lastSeq = seq;
        this.data.items.set(seq, text);
    }
    async readItem(h) {
        const t = this.data.items.get(h.seq);
        return t ? ({ ...JSON.parse(t), bytes: h.bytes }) : null;
    }
    async removeItem(h) { this.data.items.delete(h.seq); }
    async moveToQuarantine(h, reason) {
        this.data.quarantined.push({ seq: h.seq, text: this.data.items.get(h.seq) ?? "", reason });
        this.data.items.delete(h.seq);
    }
    async persistState(state) { this.data.state = { ...state }; }
}
/** In-memory spool with the same semantics (not durable; for tests). */
export function createMemorySpool(data = emptyMemorySpoolData(), limits = {}, now = () => new Date()) {
    return new MemorySpool(data, limits, now);
}
// ---------- on disk ----------
const ITEM_RX = /^(\d{16})\.([a-z]+)\.([a-z0-9-]+)\.json$/;
const pad = (n) => String(n).padStart(16, "0");
async function fsyncDir(dir) {
    // Directory fsync makes the rename durable on Linux; Windows cannot open directories, where NTFS journals renames.
    let fh;
    try {
        fh = await fsp.open(dir, "r");
        await fh.sync();
    }
    catch { /* not supported on this platform */ }
    finally {
        await fh?.close().catch(() => undefined);
    }
}
/** Write to a temp file, fsync, rename over the target, fsync the directory. */
async function atomicWrite(dir, name, text) {
    const tmp = join(dir, `.${name}.${process.pid}.${Date.now()}.tmp`);
    const fh = await fsp.open(tmp, "w");
    try {
        await fh.writeFile(text, "utf8");
        await fh.sync();
    }
    finally {
        await fh.close();
    }
    await fsp.rename(tmp, join(dir, name));
    await fsyncDir(dir);
}
class FileSpool extends BaseSpool {
    constructor(dir, limits, now) {
        super(limits, now);
        this.dir = dir;
        this.items = join(dir, "items");
        this.bad = join(dir, "quarantine");
    }
    async open() {
        await fsp.mkdir(this.items, { recursive: true });
        await fsp.mkdir(this.bad, { recursive: true });
        try {
            this.state = JSON.parse(await fsp.readFile(join(this.dir, "state.json"), "utf8"));
        }
        catch (e) {
            if (e.code !== "ENOENT")
                throw new Error(`relay spool state.json unreadable: ${e.message}`);
        }
        try {
            this.lastSeq = Number(JSON.parse(await fsp.readFile(join(this.dir, "seq.json"), "utf8")).lastSeq) || 0;
        }
        catch {
            this.lastSeq = 0;
        }
        for (const name of await fsp.readdir(this.items)) {
            if (name.endsWith(".tmp")) {
                await fsp.unlink(join(this.items, name)).catch(() => undefined);
                continue;
            } // never renamed: not acknowledged to anyone
            const m = name.match(ITEM_RX);
            if (!m || !KINDS.includes(m[2]))
                continue;
            const st = await fsp.stat(join(this.items, name));
            const seq = Number(m[1]);
            this.index.push({ seq, kind: m[2], tag: m[3], bytes: st.size, createdAt: st.mtime.toISOString() });
            this.lastSeq = Math.max(this.lastSeq, seq);
        }
        this.index.sort((a, b) => a.seq - b.seq);
        this.quarantinedCount = (await fsp.readdir(this.bad)).filter((n) => n.endsWith(".json")).length;
        return this;
    }
    file(h) { return `${pad(h.seq)}.${h.kind}.${h.tag}.json`; }
    async persistItem(seq, kind, tag, text) {
        // The counter is made durable first: a crash in between leaves a gap in seq, never a reused one.
        await atomicWrite(this.dir, "seq.json", JSON.stringify({ lastSeq: seq }));
        await atomicWrite(this.items, this.file({ seq, kind, tag }), text);
    }
    async readItem(h) {
        const path = join(this.items, this.file(h));
        let text;
        try {
            text = await fsp.readFile(path, "utf8");
        }
        catch {
            return null;
        }
        try {
            const o = JSON.parse(text);
            return { seq: h.seq, kind: h.kind, tag: h.tag, bytes: h.bytes, createdAt: o.createdAt ?? h.createdAt, body: o.body, meta: o.meta ?? {} };
        }
        catch {
            // Unreadable content: set aside (never deleted) so the queue keeps moving, and say so loudly.
            await fsp.rename(path, join(this.bad, `${this.file(h)}`)).catch(() => undefined);
            this.index = this.index.filter((x) => x.seq !== h.seq);
            this.quarantinedCount++;
            this.warn("corrupt_item", `spool item seq ${h.seq} is not valid JSON; moved to quarantine`);
            return null;
        }
    }
    async removeItem(h) {
        await fsp.unlink(join(this.items, this.file(h))).catch((e) => { if (e.code !== "ENOENT")
            throw e; });
        await fsyncDir(this.items);
    }
    async moveToQuarantine(h, reason) {
        await atomicWrite(this.bad, `${this.file(h)}.reason.txt`, `${this.now().toISOString()} ${reason}\n`);
        await fsp.rename(join(this.items, this.file(h)), join(this.bad, this.file(h)));
        await fsyncDir(this.items);
    }
    async persistState(state) {
        await atomicWrite(this.dir, "state.json", JSON.stringify(state));
    }
}
/**
 * On-disk spool: one JSON file per item under `<dir>/items` (`<seq>.<kind>.<tag>.json`), written with
 * temp file + fsync + rename + directory fsync; seq counter in `seq.json`, key/value state in `state.json`,
 * items the cloud refused for good under `<dir>/quarantine`.
 */
export async function openFileSpool(dir, limits = {}, now = () => new Date()) {
    return new FileSpool(dir, limits, now).open();
}
