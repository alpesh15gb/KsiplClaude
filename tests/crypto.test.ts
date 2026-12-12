import { afterEach, describe, expect, it } from "vitest";
import { decryptField, encryptField, last4 } from "@/lib/crypto";
import { TEST_FIELD_ENCRYPTION_KEY } from "./helpers/env";

describe("encryptField / decryptField", () => {
  afterEach(() => {
    process.env.FIELD_ENCRYPTION_KEY = TEST_FIELD_ENCRYPTION_KEY;
  });

  it("round-trips a PAN and a bank account number", () => {
    for (const v of ["ABCPM1234K", "123456789012", "ॐ unicode ✓"]) {
      const enc = encryptField(v);
      expect(enc.startsWith("v1:")).toBe(true);
      expect(enc).not.toContain(v);
      expect(decryptField(enc)).toBe(v);
    }
  });

  it("uses a fresh IV every time", () => {
    const a = encryptField("ABCPM1234K");
    const b = encryptField("ABCPM1234K");
    expect(a).not.toBe(b);
    expect(a.split(":")[1]).not.toBe(b.split(":")[1]);
    expect(Buffer.from(a.split(":")[1], "base64")).toHaveLength(12);
  });

  it("returns null for empty input", () => {
    expect(decryptField(null)).toBeNull();
    expect(decryptField(undefined)).toBeNull();
    expect(decryptField("")).toBeNull();
  });

  it("throws on tampered ciphertext", () => {
    const [v, iv, tag, ct] = encryptField("ABCPM1234K").split(":");
    const bytes = Buffer.from(ct, "base64");
    bytes[0] ^= 0xff;
    expect(() => decryptField([v, iv, tag, bytes.toString("base64")].join(":"))).toThrow();
  });

  it("throws on a tampered auth tag", () => {
    const [v, iv, tag, ct] = encryptField("ABCPM1234K").split(":");
    const t = Buffer.from(tag, "base64");
    t[0] ^= 0x01;
    expect(() => decryptField([v, iv, t.toString("base64"), ct].join(":"))).toThrow();
  });

  it("throws on an unknown format", () => {
    expect(() => decryptField("v2:a:b:c")).toThrow(/Unrecognised encrypted value/);
    expect(() => decryptField("plain-text")).toThrow(/Unrecognised encrypted value/);
  });

  it("can't be decrypted with a different key", () => {
    const enc = encryptField("ABCPM1234K");
    process.env.FIELD_ENCRYPTION_KEY = "ff".repeat(32);
    expect(() => decryptField(enc)).toThrow();
  });

  it("gives a clear error when the key is missing or malformed", () => {
    delete process.env.FIELD_ENCRYPTION_KEY;
    expect(() => encryptField("x")).toThrow(/FIELD_ENCRYPTION_KEY must be set to 64 hex characters/);
    process.env.FIELD_ENCRYPTION_KEY = "abc123";
    expect(() => encryptField("x")).toThrow(/FIELD_ENCRYPTION_KEY/);
    process.env.FIELD_ENCRYPTION_KEY = "zz".repeat(32);
    expect(() => decryptField("v1:a:b:c")).toThrow(/FIELD_ENCRYPTION_KEY/);
  });
});

describe("last4", () => {
  it("keeps the last four characters, ignoring spaces", () => {
    expect(last4("1234 5678 9012")).toBe("9012");
    expect(last4("ABCPM1234K")).toBe("234K");
    expect(last4("12")).toBe("12");
  });
});
