/* eslint-disable */
import type { RelayKind } from "./protocol.js";
export type SpoolKind = Exclude<RelayKind, "heartbeat">;
/** Header of a spooled item, kept in memory (from the file name and size; no file read). */
export interface SpoolHeader {
    seq: number;
    kind: SpoolKind;
    /** Local job tag ("webhook", "poll", "reconcile", "devices", "pings"). */
    tag: string;
    bytes: number;
    createdAt: string;
}
export interface SpoolItem extends SpoolHeader {
    body: unknown;
    /** Local only, never sent: e.g. { cursorAfter } of a cursor-poller batch. */
    meta: Record<string, unknown>;
}
export interface SpoolStats {
    count: number;
    bytes: number;
    oldest: SpoolHeader | null;
    quarantined: number;
}
export interface SpoolWarning {
    type: "over_soft_limit" | "quarantined" | "corrupt_item";
    message: string;
    stats: SpoolStats;
}
export declare class SpoolFullError extends Error {
    readonly stats: SpoolStats;
    constructor(stats: SpoolStats);
}
export interface SpoolLimits {
    /** Warn (oldest item first) above this many bytes. Default 512 MB. */
    softMaxBytes?: number;
    /** Refuse new items above this many bytes (never drops old ones). Default: no hard limit. */
    hardMaxBytes?: number;
    onWarning?: (w: SpoolWarning) => void;
}
export interface RelaySpool {
    /** Assigns the next seq and stores the item durably before resolving. */
    append(kind: SpoolKind, body: unknown, opts?: {
        tag?: string;
        meta?: Record<string, unknown>;
    }): Promise<SpoolHeader>;
    /** Oldest pending items (by seq), full content. */
    peek(limit?: number): Promise<SpoolItem[]>;
    /** Pending headers, oldest first (cheap). */
    pending(): SpoolHeader[];
    hasPending(tag: string): boolean;
    /** Removes an acknowledged item. Unknown seq is a no-op. */
    ack(seq: number): Promise<void>;
    /** Moves an item the cloud rejected for good out of the queue, keeping it on disk for an admin. Never deletes. */
    quarantine(seq: number, reason: string): Promise<void>;
    stats(): SpoolStats;
    /** Small durable key/value state (poll cursor, last reconcile date). */
    getState(key: string): string | null;
    setState(key: string, value: string | null): Promise<void>;
    close(): Promise<void>;
}
/** Backing data of a memory spool; pass the same object to a new spool to simulate a process restart. */
export interface MemorySpoolData {
    items: Map<number, string>;
    lastSeq: number;
    state: Record<string, string>;
    quarantined: Array<{
        seq: number;
        text: string;
        reason: string;
    }>;
}
export declare const emptyMemorySpoolData: () => MemorySpoolData;
/** In-memory spool with the same semantics (not durable; for tests). */
export declare function createMemorySpool(data?: MemorySpoolData, limits?: SpoolLimits, now?: () => Date): RelaySpool;
/**
 * On-disk spool: one JSON file per item under `<dir>/items` (`<seq>.<kind>.<tag>.json`), written with
 * temp file + fsync + rename + directory fsync; seq counter in `seq.json`, key/value state in `state.json`,
 * items the cloud refused for good under `<dir>/quarantine`.
 */
export declare function openFileSpool(dir: string, limits?: SpoolLimits, now?: () => Date): Promise<RelaySpool>;
