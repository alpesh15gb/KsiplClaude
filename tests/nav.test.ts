import { describe, expect, it } from "vitest";
import { isSettingsPath, navFor, settingsFor, SETTINGS_ITEMS } from "@/lib/nav";
import type { AppRole } from "@/lib/rbac";

const labels = (roles: AppRole[]) => navFor(roles).map((g) => g.label ?? "(main)");
const hrefs = (roles: AppRole[]) => navFor(roles).flatMap((g) => g.items.map((i) => i.href));

describe("sidebar menu", () => {
  it("collapses every settings screen into one Settings entry for HR", () => {
    const h = hrefs(["HR_ADMIN", "EMPLOYEE"]);
    expect(h).toContain("/settings");
    for (const s of SETTINGS_ITEMS) expect(h).not.toContain(s.href);
    expect(labels(["HR_ADMIN", "EMPLOYEE"])).toEqual(["(main)", "My team", "Company", "Insights", "Administration"]);
  });

  it("gives a plain employee a short menu with no settings", () => {
    const h = hrefs(["EMPLOYEE"]);
    expect(h).not.toContain("/settings");
    expect(h).toContain("/me");
    expect(labels(["EMPLOYEE"])).toContain("My work");
    expect(labels(["EMPLOYEE"])).not.toContain("Company");
  });

  it("puts Approvals at the top for anyone who approves", () => {
    const main = navFor(["MANAGER", "EMPLOYEE"])[0];
    expect(main.items.map((i) => i.href)).toEqual(expect.arrayContaining(["/", "/approvals"]));
  });

  it("keeps Holidays inside Leave instead of the menu", () => {
    expect(hrefs(["EMPLOYEE"])).not.toContain("/leave/holidays");
  });

  it("never lists the same link twice", () => {
    for (const roles of [["HR_ADMIN", "EMPLOYEE"], ["MD", "MANAGER", "EMPLOYEE"], ["AUDITOR"], ["PAYROLL_ADMIN", "EMPLOYEE"]] as AppRole[][]) {
      const h = hrefs(roles);
      expect(new Set(h).size).toBe(h.length);
    }
  });
});

describe("settings page", () => {
  it("shows HR the company setup screens and an auditor nothing", () => {
    const hr = settingsFor(["HR_ADMIN"]).map((i) => i.href);
    expect(hr).toEqual(expect.arrayContaining(["/organization", "/organization/branches", "/hierarchy", "/access"]));
    expect(settingsFor(["AUDITOR"])).toEqual([]);
    expect(settingsFor(["EMPLOYEE"])).toEqual([]);
  });

  it("knows which pages belong to Settings", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/organization/branches")).toBe(true);
    expect(isSettingsPath("/leave/settings")).toBe(true);
    expect(isSettingsPath("/people")).toBe(false);
    expect(isSettingsPath("/leave")).toBe(false);
  });
});
