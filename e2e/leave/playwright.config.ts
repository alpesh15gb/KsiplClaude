// Leave module end-to-end tests. Needs the app running with the demo seed:
//   npm run db:seed && npm run dev   then   npx playwright test -c e2e/leave/playwright.config.ts
// The API tests need no browser; the screen tests need Playwright's Chromium.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  timeout: 60_000,
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000" },
  reporter: [["list"]],
});
