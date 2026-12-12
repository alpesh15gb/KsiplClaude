/* eslint-disable */
import type { EbioRecord } from "../types.js";
export type { EbioRecord } from "../types.js";
/** Right-pads the webhook password with "1" to 32 chars (essl1234 -> essl1234111111111111111111111111). Part A 1.4. */
export declare function padPassword(pw: string): string;
/** AES-256-CBC, key = padded password as raw bytes, IV = 16 zero bytes, PKCS7. Whitespace in the base64 is ignored. Part A 1.4. */
export declare function decryptEbioPayload(base64: string, password: string): string;
/** Same scheme in reverse. For tests and the device simulator only; the HRMS never encrypts webhook bodies. */
export declare function encryptEbioPayload(plaintext: string, password: string): string;
/**
 * Repairs seen in the vendor sample (Part A 1.5): BOM, curly double quotes, raw CR/LF/TAB inside strings
 * (each run becomes one space), trailing commas before } or ].
 */
export declare function repairJsonText(text: string): string;
/** JSON.parse, then the repairs, then concatenated top-level values (returned as an array). Throws if all fail. */
export declare function parseTolerantJson(text: string): unknown;
/**
 * Classifies a parsed webhook body (Part A 1.2 / Part B 1.3 step 2). Encrypted shapes: {"data":"<b64>"},
 * {"data":["<b64>",...]}, [{"data":"<b64>"},...] (also from concatenated objects). Anything else is plain.
 * Throws on a body mixing encrypted and plain items.
 */
export declare function classifyBody(parsed: unknown): {
    encrypted: true;
    blobs: string[];
} | {
    encrypted: false;
    value: unknown;
};
/**
 * Flattens every plain batch shape into records: a record, an array of records, {"data": record | [...]},
 * nested arrays. A {"data": "<base64>"} string is not handled here (decrypt first, classifyBody). Part A 1.2.
 */
export declare function toRecords(parsed: unknown): Record<string, unknown>[];
export type NormalizeError = {
    error: string;
    raw: Record<string, unknown>;
};
/**
 * One webhook / API record -> EbioRecord, or an error for that record alone (Part A 1.3/1.5, Part B 1.3 step 3).
 * EmployeeCode is kept exact (outer whitespace trimmed only; case and leading zeros kept). LogDate must be a real
 * time (canonical via parseLocal). Serial and Direction upper-cased; other values whitespace-collapsed.
 */
export declare function normalizeRecord(o: Record<string, unknown>): EbioRecord | NormalizeError;
export declare const isNormalizeError: (r: EbioRecord | NormalizeError) => r is NormalizeError;
/** Garbled-plaintext check for decrypted records: U+FFFD or C0 controls other than CR, LF, TAB (CBC is malleable, Part B 1.2). */
export declare function looksTampered(r: unknown): boolean;
/** "lat,lng" (also "0, 0") -> numbers; "0,0", unparsable or out-of-range values = no fix (null). Part A 1.3. */
export declare function parseGps(gps: string | null | undefined): {
    lat: number;
    lng: number;
} | null;
