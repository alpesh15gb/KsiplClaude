// Relay helpers behind the Devices screen (src/lib/services/devices.ts).
import { describe, expect, it } from "vitest";
import { agoWords, newRelayId, newRelaySecret, readHeartbeat, relayState, RELAY_SILENT_MIN } from "@/lib/services/devices";
import { decryptField, encryptField } from "@/lib/crypto";

const now = new Date("2026-12-11T10:00:00Z");
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe("relay secret and id", () => {
  it("is 32 random bytes as base64url, different every time, and survives encryption", () => {
    const a = newRelaySecret();
    const b = newRelaySecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
    expect(a).not.toBe(b);
    expect(decryptField(encryptField(a))).toBe(a);
  });
  it("builds a relay id the relay accepts", () => {
    const id = newRelayId("Main eBioServer (Pune)");
    expect(id).toMatch(/^relay-main-ebioserver-pune-[0-9a-f]{6}$/);
    expect(id.length).toBeLessThanOrEqual(64);
    expect(newRelayId("!!!")).toMatch(/^relay-office-[0-9a-f]{6}$/);
  });
});

describe("relay status", () => {
  it("is connected within the silent limit, silent after it, never without a message", () => {
    expect(relayState(minsAgo(4), now)).toEqual({ state: "CONNECTED", minutesSinceSeen: 4 });
    expect(relayState(minsAgo(RELAY_SILENT_MIN), now).state).toBe("CONNECTED");
    expect(relayState(minsAgo(RELAY_SILENT_MIN + 1), now)).toEqual({ state: "SILENT", minutesSinceSeen: RELAY_SILENT_MIN + 1 });
    expect(relayState(null, now)).toEqual({ state: "NEVER", minutesSinceSeen: null });
  });
  it("words the time since the last batch", () => {
    expect(agoWords(minsAgo(0), now)).toBe("just now");
    expect(agoWords(minsAgo(1), now)).toBe("1 minute ago");
    expect(agoWords(minsAgo(4), now)).toBe("4 minutes ago");
    expect(agoWords(minsAgo(125), now)).toBe("2 hours ago");
    expect(agoWords(minsAgo(3 * 24 * 60), now)).toBe("3 days ago");
  });
});

describe("readHeartbeat", () => {
  it("reads the short form", () => {
    expect(readHeartbeat({ version: "1.0.0", host: "PUNE-HO-RELAY", ebioReachable: true, queued: 3, lastPollAt: "2026-12-11T09:55:00Z" })).toEqual({
      version: "1.0.0", host: "PUNE-HO-RELAY", ebioReachable: true, queued: 3, lastPollAt: "2026-12-11T09:55:00Z",
    });
  });
  it("reads the engine's heartbeat body", () => {
    const hb = readHeartbeat({ version: "0.3.1", startedAt: "x", spoolCount: 12, spoolBytes: 900, oldestPendingAt: null, pollCursor: "55", lastSoapOkAt: "2026-12-11T09:50:00Z", lastSoapError: null, lastForwardOkAt: null, lastForwardError: null });
    expect(hb).toEqual({ version: "0.3.1", host: null, ebioReachable: true, queued: 12, lastPollAt: "2026-12-11T09:50:00Z" });
    expect(readHeartbeat({ lastSoapOkAt: "2026-12-11T09:00:00Z", lastSoapError: "ECONNREFUSED" })?.ebioReachable).toBe(false);
  });
  it("returns null for nothing and unknowns for junk fields", () => {
    expect(readHeartbeat(null)).toBeNull();
    expect(readHeartbeat([1, 2])).toBeNull();
    expect(readHeartbeat({ version: 5, queued: "many" })).toEqual({ version: null, host: null, ebioReachable: null, queued: null, lastPollAt: null });
  });
});
