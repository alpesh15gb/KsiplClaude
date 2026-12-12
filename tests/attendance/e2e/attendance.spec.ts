// Playwright end-to-end checks for the Attendance & Shifts module, with screenshots of every screen per role.
//
// Run against a freshly seeded dev server (npm run db:seed, then npm run dev):
//   E2E_BASE_URL=http://localhost:3000 npx playwright test tests/attendance/e2e
// Needs Playwright's Chromium (npx playwright install chromium).
// Screens are saved to test-results/attendance-screens/<role>-<page>-<width>.png, flows to flow-*.png.
//
// Vitest ignores this folder (it only runs *.test.ts). The flows add a few punches and requests; reseed to reset.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.E2E_PASSWORD ?? "Demo@1234";
const SHOTS = "test-results/attendance-screens";

const ROLES = {
  md: "anil.mehta@shreeinfra.in",
  hr: "priya.nair@shreeinfra.in",
  payroll: "kavita.joshi@shreeinfra.in",
  manager: "deepa.iyer@shreeinfra.in",
  supervisor: "mahesh.jadhav@shreeinfra.in",
  employee: "arjun.deshmukh@shreeinfra.in",
  siteEmployee: "santosh.shinde@shreeinfra.in",
} as const;
type Role = keyof typeof ROLES;

const EVERYONE: Role[] = ["md", "hr", "payroll", "manager", "supervisor", "employee", "siteEmployee"];
const MANAGERS: Role[] = ["md", "hr", "payroll", "manager", "supervisor"];

// Pages and who may open them (allowed = 200, everyone else = 403), as checked on the seeded app.
const PAGES: { path: string; name: string; allowed: Role[] }[] = [
  { path: "/attendance", name: "my-calendar", allowed: EVERYONE },
  { path: "/attendance?view=list", name: "my-list", allowed: EVERYONE },
  { path: "/attendance/payroll", name: "month-close", allowed: ["md", "hr", "payroll"] },
  { path: "/attendance/reports", name: "reports", allowed: ["md", "hr", "payroll"] },
  { path: "/attendance/alerts", name: "alerts", allowed: ["hr"] },
  { path: "/attendance/settings", name: "settings", allowed: ["hr"] },
  { path: "/team/attendance", name: "team-today", allowed: MANAGERS },
  { path: "/team/attendance?tab=muster", name: "team-muster", allowed: MANAGERS },
  { path: "/shifts", name: "shifts", allowed: MANAGERS },
  { path: "/shifts?tab=weekly-offs", name: "weekly-offs", allowed: MANAGERS },
  { path: "/shifts?tab=rotations", name: "rotations", allowed: MANAGERS },
  { path: "/shifts?tab=assign", name: "assign", allowed: MANAGERS },
  { path: "/shifts?tab=roster", name: "roster", allowed: MANAGERS },
  { path: "/devices", name: "connections", allowed: ["hr"] },
  { path: "/devices?tab=devices", name: "devices", allowed: ["hr"] },
  { path: "/devices?tab=unmapped", name: "unmapped", allowed: ["hr"] },
  { path: "/devices?tab=log", name: "sync-log", allowed: ["hr"] },
];

async function token(request: APIRequestContext, identifier: string): Promise<string> {
  const res = await request.post(`${BASE}/api/v1/auth/login`, { data: { identifier, password: PASSWORD, deviceName: "Playwright" } });
  expect(res.ok(), `login ${identifier}`).toBeTruthy();
  return (await res.json()).data.token as string;
}

async function signIn(context: BrowserContext, request: APIRequestContext, role: Role) {
  const t = await token(request, ROLES[role]);
  const url = new URL(BASE);
  await context.addCookies([{ name: "hrms_session", value: t, domain: url.hostname, path: "/", httpOnly: true, sameSite: "Lax" }]);
  return t;
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function noSidewaysScroll(page: Page, what: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${what} horizontal overflow`).toBeLessThanOrEqual(1);
}

// A 1×1 JPEG, enough for the selfie upload (the server reads the type from the bytes).
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==",
  "base64",
);

// ─── Every screen, per role, phone and desktop ─────────────────────────────

for (const role of EVERYONE) {
  test.describe(`attendance pages as ${role}`, () => {
    for (const width of [360, 1280]) {
      test(`${role} at ${width}px`, async ({ browser, request }) => {
        const context = await browser.newContext({ viewport: { width, height: width < 600 ? 780 : 900 } });
        await signIn(context, request, role);
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        for (const p of PAGES) {
          const res = await page.goto(`${BASE}${p.path}`);
          const expected = p.allowed.includes(role) ? 200 : 403;
          expect(res?.status(), `${role} ${p.path}`).toBe(expected);
          if (expected === 200) {
            await expect(page.locator("main")).toBeVisible();
            await noSidewaysScroll(page, `${role} ${p.path}`);
            await page.screenshot({ path: `${SHOTS}/${role}-${p.name}-${width}.png`, fullPage: true });
          }
        }
        expect(errors, "browser errors").toEqual([]);
        await context.close();
      });
    }
  });
}

// ─── Flows ─────────────────────────────────────────────────────────────────

test("my attendance: open a day, see its punches and the fix form", async ({ browser, request }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
  await signIn(context, request, "employee");
  const page = await context.newPage();
  await page.goto(`${BASE}/attendance?view=list`);
  // The newest past day in the list opens the day sheet.
  const firstDay = page.getByRole("button").filter({ hasText: /Present|Late|Missed punch|Half day|Absent/ }).first();
  await firstDay.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-day-sheet-360.png`, fullPage: true });
  const fix = sheet.getByRole("button", { name: /Fix this day/i });
  if ((await fix.isVisible()) && (await fix.isEnabled())) {
    await fix.click();
    await expect(page.getByRole("dialog").last()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/flow-fix-form-360.png`, fullPage: true });
  }
  await context.close();
});

test("phone punch outside the location with a selfie goes to the manager, who sees the photo", async ({ browser, request }) => {
  const emp = await token(request, ROLES.siteEmployee);
  const mgr = await token(request, ROLES.supervisor);
  const colleague = await token(request, ROLES.employee);

  const settings = await (await request.get(`${BASE}/api/v1/attendance/punch-settings`, { headers: bearer(emp) })).json();
  expect(settings.data.phonePunchAllowed).toBe(true);
  expect(settings.data.selfieRequired).toBe(true);

  const up = await request.post(`${BASE}/api/v1/attendance/selfies`, {
    headers: bearer(emp),
    multipart: { file: { name: "selfie.jpg", mimeType: "image/jpeg", buffer: TINY_JPEG } },
  });
  expect(up.status()).toBe(201);
  const selfieId = (await up.json()).data.selfieId as string;

  // A text file is not a selfie.
  const bad = await request.post(`${BASE}/api/v1/attendance/selfies`, {
    headers: bearer(emp),
    multipart: { file: { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("x".repeat(200)) } },
  });
  expect(bad.status()).toBe(422);

  // About 7 km from the Hinjewadi site: outside every allowed location.
  const punch = await request.post(`${BASE}/api/v1/attendance/mobile-punch`, {
    headers: bearer(emp),
    data: { clientMutationId: randomUUID(), lat: 18.5205, lng: 73.8567, accuracyM: 15, clientAt: new Date().toISOString(), direction: "OUT", note: "Client meeting", selfieDocumentId: selfieId },
  });
  expect(punch.status()).toBe(201);
  expect((await punch.json()).data.status).toBe("PENDING_APPROVAL");

  // The same selfie can't be used again.
  const again = await request.post(`${BASE}/api/v1/attendance/mobile-punch`, {
    headers: bearer(emp),
    data: { clientMutationId: randomUUID(), lat: 18.5914, lng: 73.739, accuracyM: 15, clientAt: new Date().toISOString(), direction: "OUT", selfieDocumentId: selfieId },
  });
  expect(again.status()).toBe(422);
  expect((await again.json()).error.code).toBe("selfie_required");

  // Who sees the photo: the employee and the manager yes, a colleague no.
  expect((await request.get(`${BASE}/api/v1/attendance/selfies/${selfieId}`, { headers: bearer(emp) })).status()).toBe(200);
  const forMgr = await request.get(`${BASE}/api/v1/attendance/selfies/${selfieId}`, { headers: bearer(mgr) });
  expect(forMgr.status()).toBe(200);
  expect(forMgr.headers()["content-type"]).toBe("image/jpeg");
  expect((await request.get(`${BASE}/api/v1/attendance/selfies/${selfieId}`, { headers: bearer(colleague) })).status()).toBe(404);

  // The manager's approvals inbox shows the punch.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(context, request, "supervisor");
  const page = await context.newPage();
  await page.goto(`${BASE}/approvals`);
  await expect(page.getByText(/Phone punch/).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-phone-punch-approval-1280.png`, fullPage: true });

  // The web address of the photo works with the manager's session.
  const img = await page.goto(`${BASE}/attendance/selfies/${selfieId}`);
  expect(img?.status()).toBe(200);
  await context.close();
});

test("faked location is refused and HR sees the alert", async ({ browser, request }) => {
  const emp = await token(request, ROLES.siteEmployee);
  const up = await request.post(`${BASE}/api/v1/attendance/selfies`, {
    headers: bearer(emp),
    multipart: { file: { name: "selfie.jpg", mimeType: "image/jpeg", buffer: TINY_JPEG } },
  });
  const selfieId = (await up.json()).data.selfieId as string;
  const r = await request.post(`${BASE}/api/v1/attendance/mobile-punch`, {
    headers: bearer(emp),
    data: { clientMutationId: randomUUID(), lat: 18.5914, lng: 73.739, accuracyM: 10, clientAt: new Date().toISOString(), direction: "IN", isMockLocation: true, selfieDocumentId: selfieId },
  });
  expect(r.status()).toBe(422);
  expect((await r.json()).error.code).toBe("mock_location");

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(context, request, "hr");
  const page = await context.newPage();
  await page.goto(`${BASE}/attendance/alerts`);
  await expect(page.getByText(/faked location/i).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-faked-location-alert-1280.png`, fullPage: true });
  await context.close();
});

test("on-duty request from the employee waits on the supervisor's team screen", async ({ browser, request }) => {
  const emp = await token(request, ROLES.siteEmployee);
  const yesterday = new Date(Date.now() + 5.5 * 3600_000 - 86400_000).toISOString().slice(0, 10);
  const r = await request.post(`${BASE}/api/v1/attendance/regularisations`, {
    headers: bearer(emp),
    data: { kind: "ON_DUTY", fromDate: yesterday, reason: "Client site visit", note: "Playwright check" },
  });
  // 201 when the day is open; 409/422 when an earlier run already raised one for this day.
  expect([201, 409, 422]).toContain(r.status());

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(context, request, "supervisor");
  const page = await context.newPage();
  await page.goto(`${BASE}/team/attendance`);
  await expect(page.getByText("Waiting for approval").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-team-pending-1280.png`, fullPage: true });
  await page.goto(`${BASE}/team/attendance?tab=muster`);
  await expect(page.locator("main")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-team-muster-1280.png`, fullPage: true });
  await context.close();
});

test("HR: month close, reports, settings and the relay card", async ({ browser, request }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(context, request, "hr");
  const page = await context.newPage();
  await page.goto(`${BASE}/attendance/payroll`);
  await expect(page.getByText("Before you lock").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-month-close-1280.png`, fullPage: true });

  // The muster CSV downloads for HR.
  const month = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
  const csv = await request.get(`${BASE}/attendance/export?kind=muster&month=${month}`, { headers: { cookie: (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ") } });
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");

  await page.goto(`${BASE}/attendance/settings`);
  await expect(page.getByText(/faked location/i).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-settings-1280.png`, fullPage: true });

  await page.goto(`${BASE}/devices`);
  await expect(page.getByText(/relay/i).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-devices-relay-1280.png`, fullPage: true });
  await context.close();
});

test("shifts: the roster week and a plan assignment preview", async ({ browser, request }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(context, request, "hr");
  const page = await context.newPage();
  await page.goto(`${BASE}/shifts?tab=roster`);
  await expect(page.locator("main")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-roster-week-1280.png`, fullPage: true });
  await page.goto(`${BASE}/shifts?tab=assign`);
  await expect(page.locator("main")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-assign-plan-1280.png`, fullPage: true });
  await context.close();
});
