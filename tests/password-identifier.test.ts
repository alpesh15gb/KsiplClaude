import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";
import { normalizeEmail, normalizePhone, parseIdentifier } from "@/lib/auth/identifier";

describe("passwordProblem", () => {
  it.each([
    ["", "Use at least 8 characters."],
    ["Ab1", "Use at least 8 characters."],
    ["Abcdef1", "Use at least 8 characters."],
    ["abcdefgh", "Use at least one letter and one number."],
    ["12345678", "Use at least one letter and one number."],
    ["!!!!!!!!", "Use at least one letter and one number."],
  ])("rejects %j", (pw, msg) => {
    expect(passwordProblem(pw)).toBe(msg);
  });

  it.each(["abcdefg1", "Demo@1234", "PASSWORD9", "पासवर्ड1234a"])("accepts %j", (pw) => {
    expect(passwordProblem(pw)).toBeNull();
  });
});

describe("hashPassword / verifyPassword", () => {
  it("hashes with bcrypt and verifies only the right password", async () => {
    const hash = await hashPassword("Demo@1234");
    expect(hash).not.toContain("Demo@1234");
    expect(hash).toMatch(/^\$2[aby]\$10\$/);
    expect(await verifyPassword("Demo@1234", hash)).toBe(true);
    expect(await verifyPassword("demo@1234", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts each hash differently", async () => {
    const [a, b] = await Promise.all([hashPassword("Same1234"), hashPassword("Same1234")]);
    expect(a).not.toBe(b);
  });
});

describe("normalizePhone", () => {
  it.each([
    ["9876543210", "9876543210"],
    ["+91 98765 43210", "9876543210"],
    ["+919876543210", "9876543210"],
    ["919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["098765-43210", "9876543210"],
    ["(987) 654-3210", "9876543210"],
    ["6000000000", "6000000000"],
  ])("normalises %j", (raw, want) => {
    expect(normalizePhone(raw)).toBe(want);
  });

  it.each([
    ["", "empty"],
    ["5876543210", "starts with 5"],
    ["0123456789", "starts with 0 after stripping nothing"],
    ["987654321", "9 digits"],
    ["98765432101", "11 digits not starting with 0"],
    ["+1 9876543210", "foreign country code"],
    ["0919876543210", "0 + 91 + number"],
    ["abcdefghij", "letters"],
  ])("rejects %j (%s)", (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });
});

describe("normalizeEmail", () => {
  it("trims and lower-cases", () => {
    expect(normalizeEmail("  Priya.Nair@ShreeInfra.IN ")).toBe("priya.nair@shreeinfra.in");
  });
  it.each(["priya", "priya@", "@shreeinfra.in", "priya@shreeinfra", "pri ya@shreeinfra.in"])("rejects %j", (e) => {
    expect(normalizeEmail(e)).toBeNull();
  });
});

describe("parseIdentifier", () => {
  it("treats anything with @ as an email", () => {
    expect(parseIdentifier(" Anil.Mehta@ShreeInfra.in ")).toEqual({ kind: "email", value: "anil.mehta@shreeinfra.in" });
    expect(parseIdentifier("not-an-email@")).toBeNull();
  });
  it("otherwise treats it as an Indian mobile", () => {
    expect(parseIdentifier("+91 98765 43210")).toEqual({ kind: "phone", value: "9876543210" });
    expect(parseIdentifier("098765 43210")).toEqual({ kind: "phone", value: "9876543210" });
  });
  it("returns null for junk", () => {
    expect(parseIdentifier("")).toBeNull();
    expect(parseIdentifier("   ")).toBeNull();
    expect(parseIdentifier("hello")).toBeNull();
    expect(parseIdentifier("12345")).toBeNull();
  });
});
