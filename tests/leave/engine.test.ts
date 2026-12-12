import { describe, expect, it } from "vitest";
import { computeDays, type OffLookup } from "@/lib/services/leave/engine/days";
import { validateRequest, type ValidateInput } from "@/lib/services/leave/engine/validate";
import { proposeYearEnd } from "@/lib/services/leave/engine/yearend";
import { aggregateLedger } from "@/lib/services/leave/engine/balance";
import { buildChain } from "@/lib/services/leave/engine/chain";
import { capCredit, elCredit, scheduledCredits, upfrontCredit } from "@/lib/services/leave/engine/accrual";
import { allocateCompOff, compOffAvailable } from "@/lib/services/leave/engine/compoff";
import { isWeeklyOff } from "@/lib/services/leave/engine/weekoff";
import { standardRules } from "@/lib/services/leave/engine/defaults";
import { leaveYearOf, weekday } from "@/lib/services/leave/engine/dates";
import type { EmployeeLite, PolicyRules } from "@/lib/services/leave/engine/types";

// Sundays and the second and fourth Saturdays off; 25 Dec 2026 a holiday.
const off: OffLookup = (d) => {
  if (d === "2026-12-25") return { kind: "HOLIDAY", label: "Christmas" };
  return isWeeklyOff(d, { days: [0], saturdays: [2, 4] }) ? { kind: "WEEKLY_OFF", label: "Weekly off" } : null;
};

describe("computeDays", () => {
  it("skips weekly offs and holidays", () => {
    // Thu 24 Dec – Mon 28 Dec 2026: 25 holiday, 26 is the 4th Saturday, 27 Sunday
    const r = computeDays({ from: "2026-12-24", to: "2026-12-28", fromPortion: "FULL", toPortion: "FULL", off, sandwich: false });
    expect(r.total).toBe(2);
    expect(r.offDays).toBe(3);
  });
  it("counts days between leave days when the sandwich rule is on", () => {
    const r = computeDays({ from: "2026-12-24", to: "2026-12-28", fromPortion: "FULL", toPortion: "FULL", off, sandwich: true });
    expect(r.total).toBe(5);
    expect(r.sandwichDays).toBe(3);
  });
  it("does not sandwich offs at the edges of the range", () => {
    const r = computeDays({ from: "2026-12-26", to: "2026-12-28", fromPortion: "FULL", toPortion: "FULL", off, sandwich: true });
    expect(r.total).toBe(1);
  });
  it("handles half days at the ends", () => {
    const one = computeDays({ from: "2026-12-21", to: "2026-12-21", fromPortion: "SECOND_HALF", toPortion: "SECOND_HALF", off, sandwich: false });
    expect(one.total).toBe(0.5);
    const multi = computeDays({ from: "2026-12-21", to: "2026-12-23", fromPortion: "SECOND_HALF", toPortion: "FIRST_HALF", off, sandwich: false });
    expect(multi.total).toBe(2);
  });
  it("counts every calendar day for maternity", () => {
    const r = computeDays({ from: "2026-12-24", to: "2026-12-28", fromPortion: "FULL", toPortion: "FULL", off, sandwich: false, countsOffDays: true });
    expect(r.total).toBe(5);
  });
});

const emp: EmployeeLite = { id: "e1", gender: "FEMALE", employmentTypeId: null, inProbation: false, branchId: "b1", dateOfJoining: "2022-04-01" };
function input(over: Omit<Partial<ValidateInput>, "rules"> & { rules?: Partial<PolicyRules> } = {}): ValidateInput {
  const { rules, ...rest } = over;
  const from = rest.from ?? "2026-12-21";
  const to = rest.to ?? from;
  const days = computeDays({ from, to, fromPortion: rest.fromPortion ?? "FULL", toPortion: rest.toPortion ?? "FULL", off, sandwich: false });
  return {
    today: "2026-12-11", type: { id: "cl", code: "CL", name: "Casual leave", category: "CASUAL", isPaid: true }, rules: { ...standardRules("CL"), ...rules },
    employee: emp, from, to, fromPortion: "FULL", toPortion: "FULL", days, reason: "Family function", hasDocument: false, balance: { available: 6 },
    overlaps: [], adjacent: [], requestsThisMonth: 0, usedBefore: 0, punchedDates: [], lopTypeAvailable: true, ...rest,
  };
}
const codes = (r: ReturnType<typeof validateRequest>) => r.errors.map((e) => e.code);

describe("validateRequest", () => {
  it("passes a normal request and works out the balance after", () => {
    const r = validateRequest(input());
    expect(r.errors).toEqual([]);
    expect(r.balanceAfter).toBe(5);
  });
  it("blocks more days than the balance and offers a paid + LOP split", () => {
    const r = validateRequest(input({ from: "2026-12-14", to: "2026-12-24", balance: { available: 3 } }));
    expect(codes(r).length + (r.split ? 1 : 0)).toBeGreaterThan(0);
    expect(r.split?.lopDays).toBeGreaterThan(0);
  });
  it("blocks overlapping leave", () => {
    const r = validateRequest(input({ overlaps: [{ requestId: "x", date: "2026-12-21", portion: "FULL", typeName: "Sick leave", status: "APPROVED" }] }));
    expect(codes(r)).toContain("OVERLAP");
  });
  it("blocks probationers when the type isn't allowed in probation", () => {
    const r = validateRequest(input({ employee: { ...emp, inProbation: true }, rules: { allowedInProbation: false } }));
    expect(codes(r)).toContain("PROBATION");
  });
  it("needs notice, which HR can override", () => {
    const r = validateRequest(input({ rules: { noticeDays: 30 } }));
    const n = r.errors.find((e) => e.code === "NOTICE");
    expect(n?.overridable).toBe(true);
  });
  it("blocks dates that are only weekly offs", () => {
    const r = validateRequest(input({ from: "2026-12-27", to: "2026-12-27" }));
    expect(codes(r)).toContain("NO_WORKING_DAYS");
  });
  it("blocks leave on a day the employee punched in full", () => {
    const r = validateRequest(input({ from: "2026-12-10", to: "2026-12-10", punchedDates: ["2026-12-10"], rules: { backdateDays: 7 } }));
    expect(codes(r)).toContain("PRESENT");
  });
});

describe("approval chain", () => {
  const mgr: Record<string, string | null> = { emp: "sup", sup: "head", head: "md", md: null };
  it("goes to the reporting manager", () => {
    const c = buildChain({ requesterId: "emp", managerOf: (id) => mgr[id] ?? null, days: 2, longLeaveThreshold: 5, hrApproves: false, hrApproverIds: [] });
    expect(c.map((s) => s.approverEmployeeId)).toEqual(["sup"]);
  });
  it("adds the next manager for long leave", () => {
    const c = buildChain({ requesterId: "emp", managerOf: (id) => mgr[id] ?? null, days: 8, longLeaveThreshold: 5, hrApproves: false, hrApproverIds: [] });
    expect(c.map((s) => s.approverEmployeeId)).toEqual(["sup", "head"]);
  });
  it("uses a delegate when the manager is away", () => {
    const c = buildChain({ requesterId: "emp", managerOf: (id) => mgr[id] ?? null, days: 1, longLeaveThreshold: null, hrApproves: false, hrApproverIds: [], delegateOf: (id) => (id === "sup" ? "head" : null) });
    expect(c[0].approverEmployeeId).toBe("head");
  });
  it("has no steps for the MD", () => {
    expect(buildChain({ requesterId: "md", managerOf: () => null, days: 1, longLeaveThreshold: null, hrApproves: false, hrApproverIds: [] })).toEqual([]);
  });
});

describe("accrual", () => {
  it("pro-rates a yearly credit for a mid-year joiner, in half days", () => {
    expect(upfrontCredit(12, "2026-07-15", 2026, 1, true)).toBe(6); // July to December, joining month counted
    expect(upfrontCredit(12, "2020-01-01", 2026, 1, true)).toBe(12);
  });
  it("credits monthly up to the as-of date", () => {
    const rules = { ...standardRules("CL"), accrualMethod: "MONTHLY" as const, accrualDays: 1 };
    expect(scheduledCredits(rules, "CL", "2020-01-01", 2026, 1, "2026-03-15")).toHaveLength(3);
  });
  it("earns EL as 1 day per 20 days worked (Factories Act)", () => {
    expect(elCredit(240, { accrualDays: 1, perDaysWorked: 20, minDaysWorkedBeforeAccrual: 240 })).toBe(12);
    expect(elCredit(200, { accrualDays: 1, perDaysWorked: 20, minDaysWorkedBeforeAccrual: 240 })).toBe(0);
  });
  it("caps a credit at the maximum balance", () => {
    expect(capCredit(2, 44, 45)).toBe(1);
    expect(capCredit(2, 50, 45)).toBe(0);
  });
});

describe("ledger and year-end", () => {
  it("adds up a balance from the ledger and holds pending days", () => {
    const b = aggregateLedger([{ entryType: "OPENING", days: 3 }, { entryType: "ACCRUAL", days: 12 }, { entryType: "DEBIT", days: -4 }, { entryType: "REVERSAL", days: 1 }], 2);
    expect(b.used).toBe(3);
    expect(b.available).toBe(10);
  });
  it("carries forward up to the cap and lapses the rest", () => {
    expect(proposeYearEnd(20, { carryForwardMax: 15, lapseAtYearEnd: false, encashYearly: false, encashAboveDays: null, encashMaxPerYear: null })).toMatchObject({ carryForward: 15, lapse: 5, encash: 0 });
  });
  it("encashes above the threshold before carrying forward", () => {
    expect(proposeYearEnd(50, { carryForwardMax: 30, lapseAtYearEnd: false, encashYearly: true, encashAboveDays: 30, encashMaxPerYear: 15 })).toMatchObject({ encash: 15, carryForward: 30, lapse: 5 });
  });
  it("flags a negative balance instead of posting it", () => {
    expect(proposeYearEnd(-2, { carryForwardMax: 5, lapseAtYearEnd: true, encashYearly: false, encashAboveDays: null, encashMaxPerYear: null }).exception).toBeTruthy();
  });
});

describe("comp-off", () => {
  const credits = [
    { id: "a", days: 1, usedDays: 0, expiresOn: "2027-01-20" },
    { id: "b", days: 1, usedDays: 0.5, expiresOn: "2027-01-05" },
    { id: "c", days: 1, usedDays: 0, expiresOn: "2026-12-01" },
  ];
  it("uses the credit that expires first and ignores expired ones", () => {
    expect(allocateCompOff(credits, 1, "2026-12-15")).toEqual([{ id: "b", take: 0.5 }, { id: "a", take: 0.5 }]);
    expect(compOffAvailable(credits, "2026-12-15")).toBe(1.5);
  });
  it("refuses when there isn't enough", () => {
    expect(allocateCompOff(credits, 2, "2026-12-15")).toBeNull();
  });
});

describe("dates", () => {
  it("works out weekdays and leave years", () => {
    expect(weekday("2026-12-27")).toBe(0);
    expect(leaveYearOf("2027-03-10", 4)).toBe(2026);
    expect(leaveYearOf("2027-03-10", 1)).toBe(2027);
  });
});
