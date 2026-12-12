// Loads .env (without any extra package) and points the app at the TEST
// database. Shared by vitest.config.ts and the global setup.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    out[m[1]] = value;
  }
  return out;
}

export function loadDotEnv(root: string): Record<string, string> {
  const file = path.join(root, ".env");
  return existsSync(file) ? parseDotEnv(readFileSync(file, "utf8")) : {};
}

/** Throws unless the URL clearly points at a throwaway test database. */
export function assertTestDatabaseUrl(url: string | undefined, devUrl?: string): string {
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.example). Refusing to run DB tests.");
  const dbName = new URL(url).pathname.replace(/^\//, "");
  if (!/test/i.test(dbName)) {
    throw new Error(`TEST_DATABASE_URL points at database "${dbName}", which doesn't look like a test database. Refusing.`);
  }
  if (devUrl && new URL(devUrl).pathname === new URL(url).pathname && new URL(devUrl).host === new URL(url).host) {
    throw new Error("TEST_DATABASE_URL is the same database as DATABASE_URL. Refusing.");
  }
  return url;
}

/** A fixed, fake key used only by tests (never a real secret). */
export const TEST_FIELD_ENCRYPTION_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** Environment the test workers run with. */
export function testEnv(root: string): Record<string, string> {
  const fileEnv = loadDotEnv(root);
  // Compare against the dev DB named in .env (process.env.DATABASE_URL may already be the test DB).
  const devUrl = fileEnv.DATABASE_URL;
  const testUrl = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL, devUrl);
  return {
    TEST_DATABASE_URL: testUrl,
    DATABASE_URL: testUrl,
    FIELD_ENCRYPTION_KEY: TEST_FIELD_ENCRYPTION_KEY,
    OTP_DEV_ECHO: "true",
    NODE_ENV: "test",
    AUTH_SECRET: "test-only-secret",
  };
}
