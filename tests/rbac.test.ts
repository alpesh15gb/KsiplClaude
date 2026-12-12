import { describe, expect, it } from "vitest";
import {
  ROLE_ORDER,
  ROLE_PERMISSIONS,
  can,
  canAccessPath,
  canAny,
  canGrantRole,
  canReveal,
  canRevokeRole,
  effectiveRoles,
  fieldAccess,
  permissionsOf,
  primaryRole,
  profileAccess,
  type Actor,
  type AppRole,
  type Permission,
  type SensitiveField,
} from "@/lib/rbac";

const ALL_PERMISSIONS = [...new Set(Object.values(ROLE_PERMISSIONS).flatMap((s) => [...s]))] as Permission[];
const MANAGE_PERMISSIONS = ALL_PERMISSIONS.filter((p) =>
  /\.(manage|run|approve|assign)$/.test(p) || p === "access.manage",
);

describe("effectiveRoles", () => {
  it("derives EMPLOYEE from an employee link", () => {
    expect(effectiveRoles({ stored: [], hasEmployee: true, directReportCount: 0 })).toEqual(["EMPLOYEE"]);
  });
  it("derives MANAGER from direct reports", () => {
    expect(effectiveRoles({ stored: [], hasEmployee: true, directReportCount: 3 })).toEqual(["MANAGER", "EMPLOYEE"]);
  });
  it("gives no derived roles to an external auditor with no employee record", () => {
    expect(effectiveRoles({ stored: ["AUDITOR"], hasEmployee: false, directReportCount: 0 })).toEqual(["AUDITOR"]);
  });
  it("returns roles highest first, without duplicates", () => {
    expect(
      effectiveRoles({ stored: ["PAYROLL_ADMIN", "HR_ADMIN", "HR_ADMIN"], hasEmployee: true, directReportCount: 1 }),
    ).toEqual(["HR_ADMIN", "PAYROLL_ADMIN", "MANAGER", "EMPLOYEE"]);
    expect(effectiveRoles({ stored: ["AUDITOR", "MD"], hasEmployee: true, directReportCount: 2 })).toEqual([
      "MD",
      "AUDITOR",
      "MANAGER",
      "EMPLOYEE",
    ]);
  });
  it("gives nothing to a user with no roles and no employee", () => {
    expect(effectiveRoles({ stored: [], hasEmployee: false, directReportCount: 0 })).toEqual([]);
  });
});

describe("primaryRole", () => {
  it("is the first (highest) role", () => {
    expect(primaryRole(["HR_ADMIN", "MANAGER", "EMPLOYEE"])).toBe("HR_ADMIN");
    expect(primaryRole(["MANAGER", "EMPLOYEE"])).toBe("MANAGER");
  });
  it("defaults to EMPLOYEE when there are no roles", () => {
    expect(primaryRole([])).toBe("EMPLOYEE");
  });
  it("follows spec §3.2 order MD > HR Admin > Payroll Admin > Manager > Employee", () => {
    const order = ROLE_ORDER.filter((r) => r !== "AUDITOR");
    expect(order).toEqual(["MD", "HR_ADMIN", "PAYROLL_ADMIN", "MANAGER", "EMPLOYEE"]);
  });
});

describe("can / canAny / permissionsOf", () => {
  it("is the union of every role held", () => {
    const roles: AppRole[] = ["PAYROLL_ADMIN", "MANAGER", "EMPLOYEE"];
    expect(can(roles, "payroll.run")).toBe(true); // from Payroll Admin
    expect(can(roles, "tasks.assign")).toBe(true); // from Manager
    expect(can(roles, "leave.self")).toBe(true); // from Employee
    expect(can(roles, "employee.manage")).toBe(false); // from nobody
    const union = permissionsOf(roles);
    for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) expect(union).toContain(p);
    expect(new Set(union).size).toBe(union.length);
  });
  it("canAny is true when any permission matches", () => {
    expect(canAny(["EMPLOYEE"], ["employee.manage", "leave.self"])).toBe(true);
    expect(canAny(["EMPLOYEE"], ["employee.manage", "payroll.run"])).toBe(false);
    expect(canAny(["EMPLOYEE"], [])).toBe(false);
  });
  it("denies everything with no roles", () => {
    expect(can([], "directory.view")).toBe(false);
    expect(permissionsOf([])).toEqual([]);
  });
});

// Spec §3.4 permission matrix, key cells. true = must have, false = must not.
const MATRIX: Record<AppRole, Partial<Record<Permission, boolean>>> = {
  MD: {
    "org.view": true, "employee.view.all": true, "attendance.all": true, "leave.all": true,
    "payroll.view": true, "payroll.approve": true, "reports.all": true, "reports.payroll": true,
    "audit.view": true, "access.manage": true, "tasks.assign": true, "tasks.viewAll": true,
    // read-mostly: edits need HR Admin
    "employee.manage": false, "org.manage": false, "hierarchy.manage": false, "payroll.run": false,
    "attendance.manage": false, "settings.manage": false,
  },
  HR_ADMIN: {
    "employee.manage": true, "employee.view.all": true, "org.manage": true, "org.statutory.manage": true,
    "hierarchy.manage": true, "access.manage": true, "attendance.manage": true, "leave.manage": true,
    "devices.manage": true, "settings.manage": true, "audit.view": true, "assets.manage": true,
    "payroll.view": true,
    "payroll.approve": false, // only MD approves a payroll run
  },
  PAYROLL_ADMIN: {
    "payroll.view": true, "payroll.run": true, "reports.payroll": true, "org.statutory.manage": true,
    "employee.view.all": true,
    "employee.manage": false, "org.manage": false, "hierarchy.manage": false, "access.manage": false,
    "payroll.approve": false, "audit.view": false, "devices.manage": false,
  },
  AUDITOR: {
    "audit.view": true, "reports.all": true, "reports.payroll": true,
    "employee.view.all": false, "payroll.view": false, "attendance.all": false,
  },
  MANAGER: {
    "employee.view.team": true, "attendance.team": true, "leave.team": true, "tasks.assign": true,
    "timesheet.team": true, "reports.team": true,
    "employee.view.all": false, "employee.manage": false, "attendance.all": false, "payroll.view": false,
    "reports.all": false, "audit.view": false, "tasks.viewAll": false,
  },
  EMPLOYEE: {
    "attendance.self": true, "leave.self": true, "tasks.self": true, "timesheet.self": true,
    "payroll.self": true, "assets.self": true, "directory.view": true, "orgchart.view": true,
    "approvals.inbox": true,
    "employee.view.team": false, "employee.view.all": false, "attendance.team": false, "tasks.assign": false,
    "reports.team": false, "payroll.view": false, "audit.view": false,
  },
};

describe("role permission matrix (spec §3.4)", () => {
  for (const [role, cells] of Object.entries(MATRIX) as [AppRole, Partial<Record<Permission, boolean>>][]) {
    describe(role, () => {
      it.each(Object.entries(cells) as [Permission, boolean][])(`%s -> %s`, (perm, want) => {
        expect(can([role], perm)).toBe(want);
      });
    });
  }

  it("HR Admin manages employees and prepares payroll (spec §3.4), but never approves a run", () => {
    // Recorded so a change is deliberate. The brief said `payroll.run` should be "no" for HR Admin,
    // but spec §3.4 says HR Admin is "Full" for "Prepare and compute payroll run"; rbac.ts follows the spec.
    expect(can(["HR_ADMIN"], "employee.manage")).toBe(true);
    expect(can(["HR_ADMIN"], "payroll.run")).toBe(true);
    expect(can(["HR_ADMIN"], "payroll.approve")).toBe(false);
  });

  it("Auditor is read-only: no manage, run, approve, assign or self-service action", () => {
    for (const p of MANAGE_PERMISSIONS) expect(can(["AUDITOR"], p), p).toBe(false);
    for (const p of ROLE_PERMISSIONS.AUDITOR) expect(p).toMatch(/\.(view|all|payroll)$/);
  });

  it("Employee is self-only: every permission is self-service or the shared directory/org chart", () => {
    for (const p of ROLE_PERMISSIONS.EMPLOYEE) {
      expect(["directory.view", "orgchart.view", "org.view", "approvals.inbox"].includes(p) || p.endsWith(".self"), p).toBe(true);
    }
  });

  it("every role except Auditor keeps employee self-service (roles never remove it)", () => {
    for (const role of ROLE_ORDER.filter((r) => r !== "AUDITOR")) {
      for (const p of ROLE_PERMISSIONS.EMPLOYEE) expect(can([role], p), `${role} ${p}`).toBe(true);
    }
  });
});

// ─── Sensitive fields ──────────────────────────────────────────────────────

function actor(roles: AppRole[], over: Partial<Actor> = {}): Actor {
  return { userId: "u", roles, employeeId: "me", teamIds: new Set(), ...over };
}

const TARGET = "t";
const self = actor(["EMPLOYEE"], { employeeId: TARGET });
const managerOfTarget = actor(["MANAGER", "EMPLOYEE"], { teamIds: new Set([TARGET]) });
const unrelated = actor(["EMPLOYEE"]);
const otherManager = actor(["MANAGER", "EMPLOYEE"], { teamIds: new Set(["someone-else"]) });
const hr = actor(["HR_ADMIN", "EMPLOYEE"], { hrCanSeeSalary: true });
const hrDefault = actor(["HR_ADMIN", "EMPLOYEE"]); // switch not set = on (spec default)
const hrNoSalary = actor(["HR_ADMIN", "EMPLOYEE"], { hrCanSeeSalary: false });
const payroll = actor(["PAYROLL_ADMIN", "EMPLOYEE"]);
const md = actor(["MD", "EMPLOYEE"]);
const auditor = actor(["AUDITOR"], { employeeId: null });

type Row = [string, Actor, Record<SensitiveField, string>];
// Spec §3.5 table.
const FIELD_TABLE: Row[] = [
  ["self", self, { pan: "full", aadhaar: "last4", bank: "last4", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["manager of target", managerOfTarget, { pan: "none", aadhaar: "none", bank: "none", uanEsic: "none", personal: "none", personalContact: "full" }],
  ["manager of someone else", otherManager, { pan: "none", aadhaar: "none", bank: "none", uanEsic: "none", personal: "none", personalContact: "none" }],
  ["unrelated employee", unrelated, { pan: "none", aadhaar: "none", bank: "none", uanEsic: "none", personal: "none", personalContact: "none" }],
  ["HR Admin (can see salary)", hr, { pan: "full", aadhaar: "last4", bank: "masked", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["HR Admin (switch unset)", hrDefault, { pan: "full", aadhaar: "last4", bank: "masked", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["HR Admin (no salary)", hrNoSalary, { pan: "full", aadhaar: "last4", bank: "none", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["Payroll Admin", payroll, { pan: "full", aadhaar: "last4", bank: "full", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["MD", md, { pan: "masked", aadhaar: "last4", bank: "masked", uanEsic: "full", personal: "full", personalContact: "full" }],
  ["Auditor", auditor, { pan: "masked", aadhaar: "none", bank: "none", uanEsic: "masked", personal: "none", personalContact: "none" }],
];

describe("fieldAccess (spec §3.5)", () => {
  for (const [label, a, want] of FIELD_TABLE) {
    it(`${label}`, () => {
      const got = Object.fromEntries(
        (Object.keys(want) as SensitiveField[]).map((f) => [f, fieldAccess(a, TARGET, f)]),
      );
      expect(got).toEqual(want);
    });
  }

  it("dotted-line team membership alone doesn't open personal contact", () => {
    const dotted = actor(["MANAGER", "EMPLOYEE"], { dottedIds: new Set([TARGET]) });
    expect(fieldAccess(dotted, TARGET, "personalContact")).toBe("none");
  });

  it("an HR Admin without the salary switch still sees their own bank last 4", () => {
    const hrSelf = actor(["HR_ADMIN", "EMPLOYEE"], { hrCanSeeSalary: false, employeeId: TARGET });
    expect(fieldAccess(hrSelf, TARGET, "bank")).toBe("last4");
  });
});

describe("canReveal", () => {
  it("bank: HR with the salary switch and Payroll only", () => {
    expect(canReveal(hr, "bank")).toBe(true);
    expect(canReveal(hrDefault, "bank")).toBe(true);
    expect(canReveal(hrNoSalary, "bank")).toBe(false);
    expect(canReveal(payroll, "bank")).toBe(true);
    expect(canReveal(md, "bank")).toBe(false);
    expect(canReveal(auditor, "bank")).toBe(false);
  });
  it("pan: MD can reveal (spec: masked, reveal); auditor can't", () => {
    expect(canReveal(md, "pan")).toBe(true);
    expect(canReveal(auditor, "pan")).toBe(false);
    expect(canReveal(self, "pan")).toBe(false);
  });
  it("nothing else is revealable", () => {
    for (const f of ["aadhaar", "uanEsic", "personal", "personalContact"] as SensitiveField[]) {
      for (const a of [hr, payroll, md, auditor, self]) expect(canReveal(a, f)).toBe(false);
    }
  });
});

describe("profileAccess", () => {
  it("company-wide viewers and self get the full profile", () => {
    for (const a of [hr, payroll, md, self]) expect(profileAccess(a, TARGET)).toBe("full");
  });
  it("managers get work details for their team (direct and dotted)", () => {
    expect(profileAccess(managerOfTarget, TARGET)).toBe("work");
    expect(profileAccess(actor(["MANAGER", "EMPLOYEE"], { dottedIds: new Set([TARGET]) }), TARGET)).toBe("work");
  });
  it("everyone else gets the directory card", () => {
    expect(profileAccess(unrelated, TARGET)).toBe("directory");
    expect(profileAccess(otherManager, TARGET)).toBe("directory");
    expect(profileAccess(auditor, TARGET)).toBe("directory");
  });
});

// ─── Roles & access ────────────────────────────────────────────────────────

describe("canGrantRole (spec §3.1)", () => {
  it("only an MD grants MD and HR Admin", () => {
    expect(canGrantRole(["MD"], "MD")).toBe(true);
    expect(canGrantRole(["MD"], "HR_ADMIN")).toBe(true);
    expect(canGrantRole(["HR_ADMIN", "EMPLOYEE"], "MD")).toBe(false);
    expect(canGrantRole(["HR_ADMIN", "EMPLOYEE"], "HR_ADMIN")).toBe(false);
  });
  it("MD and HR Admin grant Payroll Admin and Auditor", () => {
    for (const role of ["PAYROLL_ADMIN", "AUDITOR"] as const) {
      expect(canGrantRole(["MD"], role)).toBe(true);
      expect(canGrantRole(["HR_ADMIN"], role)).toBe(true);
    }
  });
  it("nobody else grants anything", () => {
    for (const actorRoles of [["PAYROLL_ADMIN"], ["AUDITOR"], ["MANAGER", "EMPLOYEE"], ["EMPLOYEE"], []] as AppRole[][]) {
      for (const role of ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "AUDITOR"] as const) {
        expect(canGrantRole(actorRoles, role), `${actorRoles.join("+")} -> ${role}`).toBe(false);
      }
    }
  });
});

describe("canRevokeRole", () => {
  it("never removes the last MD, even by an MD", () => {
    expect(canRevokeRole(["MD"], "MD", 1)).toBe(false);
    expect(canRevokeRole(["MD"], "MD", 0)).toBe(false);
  });
  it("an MD may remove an MD when another remains", () => {
    expect(canRevokeRole(["MD"], "MD", 2)).toBe(true);
    expect(canRevokeRole(["HR_ADMIN"], "MD", 2)).toBe(false);
  });
  it("follows the grant rules for other roles", () => {
    expect(canRevokeRole(["MD"], "HR_ADMIN", 1)).toBe(true);
    expect(canRevokeRole(["HR_ADMIN"], "HR_ADMIN", 1)).toBe(false);
    expect(canRevokeRole(["HR_ADMIN"], "PAYROLL_ADMIN", 1)).toBe(true);
    expect(canRevokeRole(["PAYROLL_ADMIN"], "AUDITOR", 1)).toBe(false);
  });
});

describe("canAccessPath", () => {
  const E: AppRole[] = ["EMPLOYEE"];
  const M: AppRole[] = ["MANAGER", "EMPLOYEE"];
  const cases: [string, AppRole[], boolean][] = [
    ["/dashboard", E, true], // unlisted routes are open to any signed-in user
    ["/me", E, true],
    ["/people", E, true], // directory
    ["/people/abc", E, true],
    ["/org-chart", E, true],
    ["/setup", E, false],
    ["/setup", ["HR_ADMIN"], true],
    ["/setup", ["MD"], false],
    ["/organization/branches", ["PAYROLL_ADMIN"], true], // statutory
    ["/organization", E, false],
    ["/hierarchy", ["HR_ADMIN"], true],
    ["/hierarchy", ["MD"], false],
    ["/access", ["MD"], true],
    ["/access", ["PAYROLL_ADMIN"], false],
    ["/audit", ["AUDITOR"], true],
    ["/audit", ["PAYROLL_ADMIN"], false],
    ["/audit", M, false],
    ["/team", M, true],
    ["/team", E, false],
    ["/team", ["MD"], true],
    ["/reports", M, true],
    ["/reports", E, false],
    ["/reports/payroll", ["AUDITOR"], true],
    ["/devices", ["HR_ADMIN"], true],
    ["/devices", ["MD"], false],
    ["/setupx", E, true], // prefix match is per path segment
    ["/auditor-notes", E, true],
  ];
  it.each(cases)("%s for %j -> %s", (path, roles, want) => {
    expect(canAccessPath(roles, path)).toBe(want);
  });
});
