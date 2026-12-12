/* eslint-disable */
type HeaderSource = Headers | Record<string, string | string[] | undefined>;
/** Strips brackets, ports and zone ids; "::ffff:1.2.3.4" -> "1.2.3.4". Returns null for anything not an IP. */
export declare function normalizeIp(raw: string): string | null;
/**
 * Client IP from X-Forwarded-For with `trustedProxyHops` proxies of ours in front (each appends the address it saw).
 * The client is the entry `hops` from the right; anything further left is client-supplied and ignored.
 * hops = 0 (or no header) returns X-Real-IP if present, else null (Request objects carry no socket address).
 */
export declare function clientIp(headers: HeaderSource, trustedProxyHops?: number): string | null;
/** True when `ip` matches an entry: exact IPv4 / IPv6 (any notation) or a CIDR (IPv4 or IPv6). Null ip never matches. */
export declare function ipAllowed(ip: string | null, list: string[]): boolean;
/** Constant-time string equality (hashes first, so unequal lengths leak nothing either). */
export declare function safeEqual(a: string, b: string): boolean;
export {};
