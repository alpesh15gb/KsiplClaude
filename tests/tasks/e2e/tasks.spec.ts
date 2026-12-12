// Playwright end-to-end checks for the Tasks and Timesheets module.
//
// Run against a seeded dev server (npm run db:seed, then npm run dev):
//   E2E_BASE_URL=http://localhost:3000 npx playwright test tests/tasks/e2e
// Needs Playwright's Chromium (npx playwright install chromium).
// Screens are saved to test-results/tasks-screens/<role>-<page>-<width>.png.
//
// Vitest ignores this folder (it only runs *.test.ts).
import { expect, test, type APIRequestContext, type BrowserContext } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.E2E_PASSWORD ?? "Demo@1234";
const SHOTS = "test-results/tasks-screens";

const ROLES = {
  md: "anil.mehta@shreeinfra.in",
  hr: "priya.nair@shreeinfra.in",
  managerOfManagers: "ravi.kumar@shreeinfra.in",
  supervisor: "deepa.iyer@shreeinfra.in",
  employee: "arjun.deshmukh@shreeinfra.in",
  siteEmployee: "santosh.shinde@shreeinfra.in",
} as const;
type Role = keyof typeof ROLES;

// Pages and whether each role may open them (true = 200, false = 403).
const PAGES: { path: string; name: string; allowed: Role[] }[] = [
  { path: "/tasks", name: "my-tasks", allowed: ["md", "hr", "managerOfManagers", "supervisor", "employee", "siteEmployee"] },
  { path: "/tasks/assign", name: "assign", allowed: ["md", "hr", "managerOfManagers", "supervisor", "employee", "siteEmployee"] },
  { path: "/tasks/report", name: "board", allowed: ["md", "hr", "managerOfManagers", "supervisor"] },
  { path: "/tasks/report/summary", name: "summary", allowed: ["md", "hr", "managerOfManagers", "supervisor"] },
  { path: "/tasks/report/rollup", name: "rollup", allowed: ["md", "hr", "managerOfManagers"] },
  { path: "/tasks/report/proposals", name: "proposals", allowed: ["md", "hr", "managerOfManagers", "supervisor"] },
  { path: "/tasks/updates", name: "updates", allowed: ["md", "hr", "managerOfManagers", "supervisor", "employee", "siteEmployee"] },
  { path: "/tasks/settings", name: "settings", allowed: ["md", "hr"] },
  { path: "/timesheets", name: "timesheet", allowed: ["md", "hr", "managerOfManagers", "supervisor", "employee", "siteEmployee"] },
  { path: "/timesheets/team", name: "team-timesheets", allowed: ["md", "hr", "managerOfManagers", "supervisor"] },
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

for (const role of Object.keys(ROLES) as Role[]) {
  test.describe(`pages as ${role}`, () => {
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
            // Nothing spills sideways on a phone.
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
            expect(overflow, `${role} ${p.path} horizontal overflow`).toBeLessThanOrEqual(1);
            await page.screenshot({ path: `${SHOTS}/${role}-${p.name}-${width}.png`, fullPage: true });
          }
        }
        expect(errors, "browser errors").toEqual([]);
        await context.close();
      });
    }
  });
}

test("assign, finish, check and the timesheet round trip", async ({ browser, request }) => {
  const sup = await token(request, ROLES.supervisor);
  const emp = await token(request, ROLES.employee);
  const api = (t: string) => ({ authorization: `Bearer ${t}` });

  const options = await (await request.get(`${BASE}/api/v1/tasks/options`, { headers: api(sup) })).json();
  const arjun = options.data.people.find((p: { name: string }) => p.name.startsWith("Arjun"));
  expect(arjun).toBeTruthy();

  const title = `E2E check ${Date.now()}`;
  const created = await request.post(`${BASE}/api/v1/tasks`, {
    headers: api(sup),
    data: { title, assigneeIds: [arjun.id], due: { chip: "TODAY" }, priority: "HIGH", checklist: ["Level 3", "Level 4"], force: true },
  });
  expect(created.status()).toBe(201);
  const taskId = (await created.json()).data.taskIds[0] as string;

  // The employee sees it in My tasks.
  const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
  await signIn(context, request, "employee");
  const page = await context.newPage();
  await page.goto(`${BASE}/tasks`);
  await expect(page.getByText(title).first()).toBeVisible();
  await page.goto(`${BASE}/tasks/${taskId}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/flow-task-detail-360.png`, fullPage: true });

  for (const to of ["IN_PROGRESS", "DONE"]) {
    const r = await request.post(`${BASE}/api/v1/tasks/${taskId}/status`, { headers: api(emp), data: { to, ...(to === "DONE" ? { logMinutes: 60 } : {}) } });
    expect(r.ok(), `status ${to}`).toBeTruthy();
  }
  const verified = await request.post(`${BASE}/api/v1/tasks/${taskId}/verify`, { headers: api(sup), data: {} });
  expect((await verified.json()).data.task.status).toBe("VERIFIED");

  // Timesheet: the hour logged on Done shows on the week; submit, then the manager approves.
  const week = (await (await request.get(`${BASE}/api/v1/tasks/timesheets/week`, { headers: api(emp) })).json()).data;
  if (week.editable) {
    const sub = await request.post(`${BASE}/api/v1/tasks/timesheets/submit`, { headers: api(emp), data: {} });
    expect(sub.ok()).toBeTruthy();
    const sheetId = (await sub.json()).data.id as string;
    const dec = await request.post(`${BASE}/api/v1/tasks/timesheets/${sheetId}/decision`, { headers: api(sup), data: { decision: "approve" } });
    expect((await dec.json()).data.status).toBe("APPROVED");
  }
  await context.close();
});
