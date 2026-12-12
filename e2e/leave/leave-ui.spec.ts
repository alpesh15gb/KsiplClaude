// Screen tests: each role walks the leave screens; screenshots at phone and desktop width.
// Needs Playwright's Chromium. Screenshots go to $E2E_SHOTS (default test-results/leave-shots).
import { expect, request as pw, test, type Page } from "@playwright/test";
import { token, who } from "./helpers";

const SHOTS = process.env.E2E_SHOTS ?? "test-results/leave-shots";
const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1366, height: 900 } } as const;

async function signIn(page: Page, baseURL: string, email: string) {
  const ctx = await pw.newContext({ baseURL });
  const t = await token(ctx, email);
  await ctx.dispose();
  const url = new URL(baseURL);
  await page.context().addCookies([{ name: "hrms_session", value: t, domain: url.hostname, path: "/", httpOnly: true, sameSite: "Lax" }]);
}

async function shoot(page: Page, name: string, path: string, full = true) {
  for (const [k, size] of Object.entries(sizes)) {
    await page.setViewportSize(size);
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText("Application error");
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `${SHOTS}/${name}-${k}.png`, fullPage: full });
  }
}

test.describe.serial("leave screens", () => {
  test("employee: balances, apply with live preview, holidays, comp-off", async ({ page, baseURL }) => {
    await signIn(page, baseURL!, who.meera);
    await shoot(page, "01-employee-my-leave", "/leave");
    await page.setViewportSize(sizes.desktop);
    await page.goto("/leave/apply");
    await page.getByRole("button", { name: /Casual leave/ }).click();
    const d = new Date(Date.now() + 330 * 60000 + 10 * 86400000);
    while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
    const day = d.toISOString().slice(0, 10);
    await page.getByLabel("From").fill(day);
    await page.getByLabel("Reason").fill("Cousin's wedding in Pune");
    await expect(page.getByText("Goes to")).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/02-employee-apply-preview-desktop.png`, fullPage: true });
    await page.setViewportSize(sizes.phone);
    await page.screenshot({ path: `${SHOTS}/02-employee-apply-preview-phone.png`, fullPage: true });
    await page.getByRole("button", { name: /Send .* for approval/ }).click();
    await page.waitForURL(/\/leave\/requests\//);
    await shoot(page, "03-employee-request-sent", page.url().replace(/^https?:\/\/[^/]+/, ""));
    await shoot(page, "04-employee-holidays", "/leave/holidays");
    await shoot(page, "05-employee-comp-off", "/leave/comp-off");
  });

  test("supervisor: approvals inbox, approve, team calendar", async ({ page, baseURL }) => {
    await signIn(page, baseURL!, who.deepa);
    await shoot(page, "06-supervisor-approvals", "/leave/approvals");
    await page.setViewportSize(sizes.desktop);
    await page.goto("/leave/approvals");
    const card = page.locator("div", { hasText: "Cousin's wedding in Pune" }).last();
    await card.getByRole("button", { name: "Approve" }).first().click();
    await expect(page.getByText(/approved/i).first()).toBeVisible();
    await shoot(page, "07-supervisor-team-calendar", "/leave/team", false);
  });

  test("MD: company-wide calendar", async ({ page, baseURL }) => {
    await signIn(page, baseURL!, who.anil);
    await shoot(page, "08-md-calendar-everyone", "/leave/team?scope=all", false);
  });

  test("HR: all pending, balances, policies, holiday calendars, year-end", async ({ page, baseURL }) => {
    await signIn(page, baseURL!, who.priya);
    await shoot(page, "09-hr-all-pending", "/leave/approvals?view=all");
    await shoot(page, "10-hr-balances", "/leave/balances");
    await shoot(page, "11-hr-settings", "/leave/settings");
    await shoot(page, "12-hr-state-calendars", "/leave/holidays?view=calendars");
    await page.setViewportSize(sizes.desktop);
    await page.goto("/leave/holidays?view=calendars&year=2027");
    await page.getByRole("link", { name: /Maharashtra 2027/ }).click();
    await page.waitForURL(/\/leave\/holidays\//);
    await page.screenshot({ path: `${SHOTS}/13-hr-calendar-draft-desktop.png`, fullPage: true });
    await page.getByRole("button", { name: "Prepare preview" }).count();
    await shoot(page, "14-hr-year-end", "/leave/year-end");
    await page.setViewportSize(sizes.desktop);
    await page.goto("/leave/year-end");
    const prep = page.getByRole("button", { name: /Prepare (preview|again)/ });
    await prep.click();
    await expect(page.getByText(/balances$/).first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${SHOTS}/15-hr-year-end-preview-desktop.png`, fullPage: true });
  });
});
