import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BAD_CREDENTIALS,
  LOCK_MINUTES,
  MAX_FAILED_LOGINS,
  OTP_MAX_ATTEMPTS,
  SESSION_TTL_DAYS,
  createSession,
  getSessionByToken,
  hashToken,
  loginWithPassword,
  requestOtp,
  revokeAllSessions,
  revokeSession,
  verifyOtp,
} from "@/lib/auth/service";
import { TEST_PASSWORD, createTenant, createUser, prisma, resetDb, type TestTenant } from "./helpers/db";

const DAY = 24 * 3600 * 1000;
const PHONE = "9876543210";

let t: TestTenant;

beforeEach(async () => {
  await resetDb();
  t = await createTenant();
  vi.spyOn(console, "info").mockImplementation(() => {}); // the OTP stub logs codes
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function freshUser(id: string) {
  return prisma.user.findUniqueOrThrow({ where: { id } });
}

function expectOk(r: Awaited<ReturnType<typeof loginWithPassword>>): asserts r is Extract<typeof r, { ok: true }> {
  if (!r.ok) throw new Error(`expected login to succeed, got: ${r.error}`);
}

// ─── Password login ────────────────────────────────────────────────────────

describe("loginWithPassword", () => {
  it("signs in with email, ignoring case and spaces", async () => {
    const u = await createUser(t, { email: "priya.nair@example.test" });
    const r = await loginWithPassword("  Priya.Nair@Example.TEST ", TEST_PASSWORD);
    expectOk(r);
    expect(r.user.id).toBe(u.id);
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
  });

  it.each([PHONE, "+91 98765 43210", "+919876543210", "09876543210", "098765-43210"])(
    "signs in with mobile written as %j",
    async (identifier) => {
      const u = await createUser(t, { email: null, phone: PHONE });
      const r = await loginWithPassword(identifier, TEST_PASSWORD);
      expectOk(r);
      expect(r.user.id).toBe(u.id);
    },
  );

  it("gives the same generic error for a wrong password and an unknown user", async () => {
    await createUser(t, { email: "arjun@example.test", phone: PHONE });
    const wrong = await loginWithPassword("arjun@example.test", "Wrong@1234");
    const unknownEmail = await loginWithPassword("nobody@example.test", TEST_PASSWORD);
    const unknownPhone = await loginWithPassword("9123456789", TEST_PASSWORD);
    expect(wrong).toEqual({ ok: false, error: BAD_CREDENTIALS });
    expect(unknownEmail).toEqual({ ok: false, error: BAD_CREDENTIALS });
    expect(unknownPhone).toEqual({ ok: false, error: BAD_CREDENTIALS });
  });

  it("asks for valid input before looking anyone up", async () => {
    expect(await loginWithPassword("", TEST_PASSWORD)).toEqual({ ok: false, error: expect.stringMatching(/Enter your email/) });
    expect(await loginWithPassword("a@b.in", "")).toEqual({ ok: false, error: expect.stringMatching(/Enter your email/) });
    expect(await loginWithPassword("12345", TEST_PASSWORD)).toEqual({ ok: false, error: expect.stringMatching(/valid email/) });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("refuses an OTP-only account (no password set) with the generic error", async () => {
    const u = await createUser(t, { email: "otp.only@example.test", password: null });
    expect(await loginWithPassword("otp.only@example.test", "anything1")).toEqual({ ok: false, error: BAD_CREDENTIALS });
    expect((await freshUser(u.id)).failedLoginCount).toBe(1);
  });

  it(`locks the account for ${LOCK_MINUTES} minutes after ${MAX_FAILED_LOGINS} wrong passwords`, async () => {
    const u = await createUser(t, { email: "lock@example.test" });
    for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
      await loginWithPassword("lock@example.test", "Wrong@1234");
      const mid = await freshUser(u.id);
      expect(mid.failedLoginCount).toBe(i);
      expect(mid.lockedUntil).toBeNull();
    }
    const before = Date.now();
    const fifth = await loginWithPassword("lock@example.test", "Wrong@1234");
    expect(fifth).toEqual({ ok: false, error: BAD_CREDENTIALS });

    const locked = await freshUser(u.id);
    expect(locked.failedLoginCount).toBe(MAX_FAILED_LOGINS);
    const lockMs = locked.lockedUntil!.getTime() - before;
    expect(lockMs).toBeGreaterThan(LOCK_MINUTES * 60_000 - 5_000);
    expect(lockMs).toBeLessThan(LOCK_MINUTES * 60_000 + 5_000);

    // The right password is refused while locked, and no session is made.
    const r = await loginWithPassword("lock@example.test", TEST_PASSWORD);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Too many wrong attempts/);
    expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
  });

  it("allows sign-in again once the lock has expired, and clears the counter", async () => {
    const u = await createUser(t, { email: "expired.lock@example.test" });
    await prisma.user.update({
      where: { id: u.id },
      data: { failedLoginCount: MAX_FAILED_LOGINS, lockedUntil: new Date(Date.now() - 1000) },
    });
    expectOk(await loginWithPassword("expired.lock@example.test", TEST_PASSWORD));
    const after = await freshUser(u.id);
    expect(after.failedLoginCount).toBe(0);
    expect(after.lockedUntil).toBeNull();
  });

  it("gives a fresh set of attempts after a lock expires", async () => {
    const u = await createUser(t, { email: "relock@example.test" });
    await prisma.user.update({
      where: { id: u.id },
      data: { failedLoginCount: MAX_FAILED_LOGINS, lockedUntil: new Date(Date.now() - 1000) },
    });
    await loginWithPassword("relock@example.test", "Wrong@1234");
    const after = await freshUser(u.id);
    expect(after.lockedUntil).toBeNull();
    expect(after.failedLoginCount).toBe(1);
  });

  it("refuses an inactive user even with the right password", async () => {
    const u = await createUser(t, { email: "left@example.test", isActive: false });
    const r = await loginWithPassword("left@example.test", TEST_PASSWORD);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/switched off/) });
    expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
    // A wrong password for an inactive user still gets the generic message.
    expect(await loginWithPassword("left@example.test", "Wrong@1234")).toEqual({ ok: false, error: BAD_CREDENTIALS });
  });

  it("resets the failed count and records lastLoginAt on success", async () => {
    const u = await createUser(t, { email: "reset@example.test" });
    for (let i = 0; i < 3; i++) await loginWithPassword("reset@example.test", "Wrong@1234");
    expect((await freshUser(u.id)).failedLoginCount).toBe(3);
    expectOk(await loginWithPassword("reset@example.test", TEST_PASSWORD));
    const after = await freshUser(u.id);
    expect(after.failedLoginCount).toBe(0);
    expect(after.lastLoginAt).not.toBeNull();
  });

  it("writes audit rows for success and failure", async () => {
    const u = await createUser(t, { email: "audit@example.test" });
    const meta = { ip: "203.0.113.7", userAgent: "x".repeat(400), channel: "API" as const };
    await loginWithPassword("nobody@example.test", TEST_PASSWORD, meta);
    await loginWithPassword("audit@example.test", "Wrong@1234", meta);
    await loginWithPassword("audit@example.test", TEST_PASSWORD, meta);

    const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["auth.login.failed", "auth.login.failed", "auth.login.success"]);

    const [unknown, bad, ok] = rows;
    expect(unknown).toMatchObject({ tenantId: null, userId: null, afterJson: { reason: "unknown_identifier" } });
    expect(bad).toMatchObject({
      tenantId: t.tenant.id,
      userId: u.id,
      entityType: "User",
      entityId: u.id,
      afterJson: { reason: "bad_password", failedCount: 1 },
    });
    expect(ok).toMatchObject({ tenantId: t.tenant.id, userId: u.id, afterJson: { method: "password" } });
    for (const r of rows) {
      expect(r.ip).toBe("203.0.113.7");
      expect(r.userAgent).toHaveLength(300);
      expect(r.channel).toBe("API");
      // The password never reaches the audit log.
      expect(JSON.stringify(r)).not.toContain(TEST_PASSWORD);
    }
  });
});

// ─── Sessions ──────────────────────────────────────────────────────────────

describe("sessions", () => {
  it("stores only a SHA-256 hash of the token", async () => {
    const u = await createUser(t);
    const { token, expiresAt } = await createSession(u, { deviceName: "Pixel 8", channel: "API" });
    const rows = await prisma.session.findMany({ where: { userId: u.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(rows[0].tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(rows[0])).not.toContain(token);
    expect(rows[0]).toMatchObject({ deviceName: "Pixel 8", channel: "API" });
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(SESSION_TTL_DAYS * DAY - 60_000);
  });

  it("issues a different token each time", async () => {
    const u = await createUser(t);
    const a = await createSession(u);
    const b = await createSession(u);
    expect(a.token).not.toBe(b.token);
  });

  it("getSessionByToken finds the session and its user", async () => {
    const u = await createUser(t);
    const { token } = await createSession(u);
    const s = await getSessionByToken(token);
    expect(s?.userId).toBe(u.id);
    expect(s?.user.email).toBe(u.email);
  });

  it("returns null for missing or unknown tokens", async () => {
    expect(await getSessionByToken(undefined)).toBeNull();
    expect(await getSessionByToken(null)).toBeNull();
    expect(await getSessionByToken("")).toBeNull();
    expect(await getSessionByToken("not-a-real-token")).toBeNull();
  });

  it("rejects an expired session", async () => {
    const u = await createUser(t);
    const { token } = await createSession(u);
    await prisma.session.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await getSessionByToken(token)).toBeNull();
  });

  it("rejects a session whose user has been switched off", async () => {
    const u = await createUser(t);
    const { token } = await createSession(u);
    await prisma.user.update({ where: { id: u.id }, data: { isActive: false } });
    expect(await getSessionByToken(token)).toBeNull();
  });

  it("slides the expiry forward when the session was last seen over an hour ago", async () => {
    const u = await createUser(t);
    const { token } = await createSession(u);
    const soon = new Date(Date.now() + 2 * DAY);
    await prisma.session.updateMany({
      where: { userId: u.id },
      data: { lastSeenAt: new Date(Date.now() - 2 * 3600_000), expiresAt: soon },
    });
    expect(await getSessionByToken(token)).not.toBeNull();
    const row = await prisma.session.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + (SESSION_TTL_DAYS - 1) * DAY);
    expect(Date.now() - row.lastSeenAt.getTime()).toBeLessThan(60_000);
  });

  it("doesn't touch the session again within the hour", async () => {
    const u = await createUser(t);
    const { token } = await createSession(u);
    const soon = new Date(Date.now() + 2 * DAY);
    const seen = new Date(Date.now() - 10 * 60_000);
    await prisma.session.updateMany({ where: { userId: u.id }, data: { lastSeenAt: seen, expiresAt: soon } });
    await getSessionByToken(token);
    const row = await prisma.session.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.expiresAt.getTime()).toBe(soon.getTime());
    expect(row.lastSeenAt.getTime()).toBe(seen.getTime());
  });

  it("revokeSession ends just that session", async () => {
    const u = await createUser(t);
    const a = await createSession(u);
    const b = await createSession(u);
    await revokeSession(a.token);
    expect(await getSessionByToken(a.token)).toBeNull();
    expect(await getSessionByToken(b.token)).not.toBeNull();
    const row = await prisma.session.findUniqueOrThrow({ where: { tokenHash: hashToken(a.token) } });
    expect(row.revokedAt).not.toBeNull();
    await expect(revokeSession("unknown-token")).resolves.toBeUndefined();
  });

  it("revokeAllSessions ends every session of that user only", async () => {
    const u = await createUser(t);
    const other = await createUser(t);
    const s1 = await createSession(u);
    const s2 = await createSession(u);
    const o = await createSession(other);
    await revokeAllSessions(u.id);
    expect(await getSessionByToken(s1.token)).toBeNull();
    expect(await getSessionByToken(s2.token)).toBeNull();
    expect(await getSessionByToken(o.token)).not.toBeNull();
  });
});

// ─── Mobile OTP ────────────────────────────────────────────────────────────

describe("requestOtp", () => {
  it("rejects an invalid mobile number", async () => {
    expect(await requestOtp("12345")).toEqual({ ok: false, error: expect.stringMatching(/valid 10-digit/) });
  });

  it("echoes the code in development when OTP_DEV_ECHO=true, and stores only its hash", async () => {
    await createUser(t, { email: null, phone: PHONE });
    const r = await requestOtp("+91 98765 43210");
    expect(r.ok).toBe(true);
    const code = r.ok ? r.devCode : undefined;
    expect(code).toMatch(/^[0-9]{6}$/);
    const row = await prisma.otpRequest.findFirstOrThrow({ where: { phone: PHONE } });
    expect(row.codeHash).toBe(hashToken(code!));
    expect(row.codeHash).not.toBe(code);
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
  });

  /** An SMS gateway for the tenant, with the network call stubbed out. */
  async function smsGateway() {
    await prisma.messagingSettings.create({ data: { tenantId: t.tenant.id, smsProvider: "WEBHOOK", webhookUrl: "https://sms.example.test/send" } });
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("says plainly that SMS sign-in isn't set up when no SMS provider is connected", async () => {
    vi.stubEnv("OTP_DEV_ECHO", "false");
    await createUser(t, { email: null, phone: PHONE });
    expect(await requestOtp(PHONE)).toEqual({ ok: false, error: expect.stringMatching(/isn't set up/), notSetUp: true });
    expect(await prisma.otpRequest.count()).toBe(0);
  });

  it("doesn't echo the code when OTP_DEV_ECHO is off, and texts it through the gateway", async () => {
    vi.stubEnv("OTP_DEV_ECHO", "false");
    const fetchMock = await smsGateway();
    await createUser(t, { email: null, phone: PHONE });
    expect(await requestOtp(PHONE)).toEqual({ ok: true, devCode: undefined });
    expect(console.info).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ channel: "sms", purpose: "otp", to: `91${PHONE}` });
    expect(body.code).toMatch(/^[0-9]{6}$/);
    // The code itself is never kept in the delivery log.
    expect(await prisma.notificationDelivery.count()).toBe(0);
  });

  it("never echoes the code in production, even with OTP_DEV_ECHO=true", async () => {
    vi.stubEnv("OTP_DEV_ECHO", "true");
    vi.stubEnv("NODE_ENV", "production");
    await smsGateway();
    await createUser(t, { email: null, phone: PHONE });
    expect(await requestOtp(PHONE)).toEqual({ ok: true, devCode: undefined });
    expect(console.info).not.toHaveBeenCalled();
  });

  it("doesn't reveal whether a number has an account", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await smsGateway();
    await createUser(t, { email: null, phone: PHONE });
    const known = await requestOtp(PHONE);
    const unknown = await requestOtp("9123456789");
    expect(unknown).toEqual(known);
    // A request row is stored for unknown numbers too (so rate limits behave the same).
    expect(await prisma.otpRequest.count({ where: { phone: "9123456789" } })).toBe(1);
  });

  it("gives no code to an unknown or inactive number, even in development", async () => {
    await createUser(t, { email: null, phone: "9000000001", isActive: false });
    expect(await requestOtp("9123456789")).toEqual({ ok: true, devCode: undefined });
    expect(await requestOtp("9000000001")).toEqual({ ok: true, devCode: undefined });
    expect(console.info).not.toHaveBeenCalled();
  });

  it("allows 3 codes per number per 10 minutes", async () => {
    await createUser(t, { email: null, phone: PHONE });
    for (let i = 0; i < 3; i++) expect((await requestOtp(PHONE)).ok).toBe(true);
    expect(await requestOtp(PHONE)).toEqual({ ok: false, error: expect.stringMatching(/Too many codes/) });
    expect(await prisma.otpRequest.count({ where: { phone: PHONE } })).toBe(3);
    // Another number isn't affected.
    expect((await requestOtp("9123456789")).ok).toBe(true);
  });

  it("forgets requests older than 10 minutes for the rate limit", async () => {
    await createUser(t, { email: null, phone: PHONE });
    for (let i = 0; i < 3; i++) await requestOtp(PHONE);
    await prisma.otpRequest.updateMany({ where: { phone: PHONE }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } });
    expect((await requestOtp(PHONE)).ok).toBe(true);
  });
});

describe("verifyOtp", () => {
  async function codeFor(phone = PHONE) {
    const r = await requestOtp(phone);
    if (!r.ok || !r.devCode) throw new Error("expected a dev code");
    return r.devCode;
  }
  const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");

  it("signs in with the right code and creates a session", async () => {
    const u = await createUser(t, { email: null, phone: PHONE, password: null });
    const code = await codeFor();
    const r = await verifyOtp("+91 98765 43210", code, { ip: "198.51.100.1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.user.id).toBe(u.id);
    expect((await getSessionByToken(r.token))?.userId).toBe(u.id);
    const req = await prisma.otpRequest.findFirstOrThrow({ where: { phone: PHONE } });
    expect(req.consumedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "auth.login.success" } });
    expect(audit).toMatchObject({ userId: u.id, tenantId: t.tenant.id, afterJson: { method: "otp" }, ip: "198.51.100.1" });
  });

  it("can't reuse a code", async () => {
    await createUser(t, { email: null, phone: PHONE });
    const code = await codeFor();
    expect((await verifyOtp(PHONE, code)).ok).toBe(true);
    expect((await verifyOtp(PHONE, code)).ok).toBe(false);
  });

  it("checks only the latest code requested", async () => {
    await createUser(t, { email: null, phone: PHONE });
    const first = await codeFor();
    const second = await codeFor();
    if (first !== second) expect((await verifyOtp(PHONE, first)).ok).toBe(false);
    expect((await verifyOtp(PHONE, second)).ok).toBe(true);
  });

  it("rejects a badly formed code without counting an attempt", async () => {
    await createUser(t, { email: null, phone: PHONE });
    await codeFor();
    for (const bad of ["", "12345", "1234567", "abcdef"]) {
      expect(await verifyOtp(PHONE, bad)).toEqual({ ok: false, error: "Enter the 6-digit code." });
    }
    expect((await prisma.otpRequest.findFirstOrThrow({ where: { phone: PHONE } })).attempts).toBe(0);
  });

  it(`counts wrong codes and blocks after ${OTP_MAX_ATTEMPTS}, even for the right code`, async () => {
    await createUser(t, { email: null, phone: PHONE });
    const code = await codeFor();
    for (let i = 1; i <= OTP_MAX_ATTEMPTS; i++) {
      const r = await verifyOtp(PHONE, wrongCode(code));
      expect(r).toEqual({ ok: false, error: expect.stringMatching(/isn't right/) });
      expect((await prisma.otpRequest.findFirstOrThrow({ where: { phone: PHONE } })).attempts).toBe(i);
    }
    expect(await verifyOtp(PHONE, code)).toEqual({ ok: false, error: expect.stringMatching(/Too many wrong codes/) });
    expect(await prisma.session.count()).toBe(0);
  });

  it("rejects an expired code", async () => {
    await createUser(t, { email: null, phone: PHONE });
    const code = await codeFor();
    await prisma.otpRequest.updateMany({ where: { phone: PHONE }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await verifyOtp(PHONE, code)).toEqual({ ok: false, error: expect.stringMatching(/expired/) });
    expect(await prisma.session.count()).toBe(0);
  });

  it("rejects when no code was requested", async () => {
    expect(await verifyOtp(PHONE, "123456")).toEqual({ ok: false, error: expect.stringMatching(/expired/) });
  });

  it("refuses a user switched off after the code was sent", async () => {
    const u = await createUser(t, { email: null, phone: PHONE });
    const code = await codeFor();
    await prisma.user.update({ where: { id: u.id }, data: { isActive: false } });
    expect(await verifyOtp(PHONE, code)).toEqual({ ok: false, error: expect.stringMatching(/No active account/) });
    expect(await prisma.session.count()).toBe(0);
  });
});
