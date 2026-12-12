/* eslint-disable */
/** Part A 3. */
export type EbioErrorKind = "TRANSPORT" | "HTTP_STATUS" | "SOAP_FAULT" | "RESULT_ERROR" | "AUTH" | "NOT_FOUND" | "UNPARSEABLE";
/** Discriminated result of every client call (Part A 3): expected failures never throw. */
export type EbioResult<T> = {
    ok: true;
    method: string;
    raw: string;
    value: T;
} | {
    ok: false;
    method: string;
    kind: EbioErrorKind;
    retryable: boolean;
    message: string;
    status?: number;
    timeout?: boolean;
    raw?: string;
};
export type EbioFailure = Extract<EbioResult<unknown>, {
    ok: false;
}>;
/** Thrown by `unwrap` and by guards (validation, safety). Never carries the envelope or the password. */
export declare class EbioSoapError extends Error {
    readonly method: string;
    readonly kind: EbioErrorKind | "VALIDATION" | "SAFETY";
    readonly retryable: boolean;
    readonly status?: number;
    constructor(message: string, method: string, kind: EbioSoapError["kind"], retryable?: boolean, status?: number);
}
/** Value of an ok result, or throw an EbioSoapError carrying the failure kind. */
export declare function unwrap<T>(r: EbioResult<T>): T;
/**
 * Result-string patterns, one table per server version (Part A 3 "Rules"). Defaults are heuristics.
 * Data methods test `error`/`auth`/`notFound` anchored at the start (a log row starts with digits).
 */
export interface ResultPatterns {
    success: RegExp;
    auth: RegExp;
    notFound: RegExp;
    error: RegExp;
    /** Write methods: Part A 3's words anywhere in the text (a write result is never data). */
    errorAnywhere: RegExp;
}
export declare const DEFAULT_RESULT_PATTERNS: ResultPatterns;
export type ResultMode = "data" | "write";
/**
 * Classify a <MethodResult> string (Part A 3). Data methods: empty = no records = success; anything that is
 * not an error pattern is handed to the method's parser. Write methods: only a success pattern is success;
 * an unrecognised answer is UNPARSEABLE, never silently success.
 */
export declare function classifyResult(result: string, mode: ResultMode, p?: ResultPatterns): {
    ok: true;
} | {
    ok: false;
    kind: EbioErrorKind;
    message: string;
};
/** What a method is, for retry purposes (Part A 3: commands never retried automatically). */
export type MethodKind = "read" | "upsert" | "delete" | "command";
/**
 * Part A 3 retry table. Returns how many automatic retries this failure allows in-process (0 = none).
 * TRANSPORT and 502/503/504: reads and idempotent upserts, normal budget. 500 without fault: once.
 * SOAP fault: once if the faultstring mentions timeout or deadlock. Everything else: never.
 */
export declare function retryBudget(f: {
    kind: EbioErrorKind;
    status?: number;
    message: string;
}, methodKind: MethodKind, normal: number): number;
/** Whether a failure kind is retryable at all for this method kind (the `retryable` flag on results). */
export declare function isRetryable(f: {
    kind: EbioErrorKind;
    status?: number;
    message: string;
}, methodKind: MethodKind): boolean;
/** Job-level backoff after consecutive failures (Part A 3): 30 s, 2 min, 10 min, 30 min, then hourly. */
export declare const JOB_RETRY_SCHEDULE_MS: readonly [30000, 120000, 600000, 1800000, 3600000];
export declare function jobRetryDelayMs(consecutiveFailures: number): number;
/** In-process backoff with full jitter between attempts of one call. */
export declare function backoffDelayMs(attempt: number, baseMs: number, maxMs: number, rnd?: () => number): number;
/** Part A 3: 5 consecutive failures open a circuit for that integration for 15 minutes. */
export declare const CIRCUIT_FAILURES = 5;
export declare const CIRCUIT_OPEN_MS: number;
/** Never log Password, photos or the webhook key (Part A 2.2, 3). */
export declare function redactEnvelope(xml: string): string;
