// Rules checked before a leave request is submitted (spec §6.3, §6.7).
// Returns errors (block), warnings (allowed, shown) and info lines for the live summary.
import { addDays, diffDays, fmtDate, fmtDayMonth, fmtNum, floorHalf, type ISODate } from "./dates";
import type { DayResult } from "./days";
import type { EmployeeLite, Issue, LeaveTypeLite, PolicyRules, Portion } from "./types";

export type ValidateInput = {
  today: ISODate;
  type: LeaveTypeLite;
  rules: PolicyRules;
  employee: EmployeeLite;
  from: ISODate;
  to: ISODate;
  fromPortion: Portion;
  toPortion: Portion;
  days: DayResult;
  reason: string | null;
  hasDocument: boolean;
  /** null = no balance tracking (LOP, per-event types) */
  balance: { available: number } | null;
  upcomingCredit?: { date: ISODate; days: number } | null;
  /** Active (pending/approved) leave days overlapping the range */
  overlaps: { requestId: string; date: ISODate; portion: Portion; typeName: string; status: string }[];
  /** Leave on the nearest working day before/after the range (ignoring offs), for clubbing */
  adjacent: { side: "before" | "after"; date: ISODate; leaveTypeId: string; typeName: string }[];
  requestsThisMonth: number;
  usedBefore: number; // previous requests of this type (once per employment)
  punchedDates: ISODate[];
  /** OH: is the date one of the employee's listed optional holidays, and picks so far this year */
  optionalHoliday?: { listed: boolean; picked: number; quota: number; name?: string };
  /** HR applying on behalf may override notice/back-dating */
  hrOverride?: boolean;
  lopTypeAvailable: boolean;
};

export type ValidateResult = {
  errors: Issue[];
  warnings: Issue[];
  info: string[];
  docRequired: boolean;
  docDueDate: ISODate | null;
  balanceAfter: number | null;
  usesUpcoming: boolean;
  /** Offer "Apply 2 days Casual + 1 day LOP" when short of balance */
  split: { paidDays: number; lopDays: number } | null;
};

const half = (p: Portion) => p !== "FULL";

export function validateRequest(v: ValidateInput): ValidateResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const info: string[] = [];
  const r = v.rules;
  const total = v.days.total;
  const name = v.type.name;
  const multi = v.from !== v.to;

  if (v.to < v.from) errors.push({ code: "RANGE", field: "dates", message: "The end date is before the start date." });

  // Half-days
  if (!r.halfDayAllowed && (half(v.fromPortion) || (multi && half(v.toPortion)))) {
    errors.push({ code: "NO_HALF_DAY", field: "fromPortion", message: `${name} can't be taken as a half day.` });
  }
  if (multi && v.fromPortion === "FIRST_HALF") errors.push({ code: "PORTION_FROM", field: "fromPortion", message: "A leave that continues to the next day can start in the second half, not the first." });
  if (multi && v.toPortion === "SECOND_HALF") errors.push({ code: "PORTION_TO", field: "toPortion", message: "A leave that started earlier can end after the first half, not start in the second." });

  if (v.to >= v.from && total === 0) errors.push({ code: "NO_WORKING_DAYS", field: "dates", message: "These dates are all weekly offs or holidays, so there's nothing to apply for." });

  // Eligibility
  if (r.genders.length && (!v.employee.gender || !r.genders.includes(v.employee.gender))) {
    errors.push({ code: "GENDER", field: "type", message: `${name} isn't available to you under your leave policy.` });
  }
  if (r.employmentTypeIds.length && (!v.employee.employmentTypeId || !r.employmentTypeIds.includes(v.employee.employmentTypeId))) {
    errors.push({ code: "EMPLOYMENT_TYPE", field: "type", message: `${name} isn't available for your employment type.` });
  }
  if (r.branchIds.length && (!v.employee.branchId || !r.branchIds.includes(v.employee.branchId))) {
    errors.push({ code: "BRANCH", field: "type", message: `${name} isn't available at your branch.` });
  }
  if (!r.allowedInProbation && v.employee.inProbation) {
    errors.push({ code: "PROBATION", field: "type", message: `${name} can be used after your confirmation. It still builds up while you're on probation.` });
  }
  if (r.minServiceDays > 0 && v.employee.dateOfJoining && diffDays(v.employee.dateOfJoining, v.from) < r.minServiceDays) {
    errors.push({ code: "SERVICE", field: "type", message: `${name} needs ${r.minServiceDays} days of service. You'll be eligible from ${fmtDate(addDays(v.employee.dateOfJoining, r.minServiceDays))}.` });
  }
  if (r.oncePerEmployment && v.usedBefore > 0) errors.push({ code: "ONCE", field: "type", message: `${name} can be taken once during employment, and you've already used it.` });

  // Size of request
  if (r.minPerRequest !== null && total > 0 && total < r.minPerRequest) errors.push({ code: "MIN", field: "dates", message: `${name} needs at least ${fmtNum(r.minPerRequest)} day${r.minPerRequest === 1 ? "" : "s"} per request.` });
  const maxCap = r.perEventDays ?? r.maxPerRequest;
  if (maxCap !== null && total > maxCap) errors.push({ code: "MAX", field: "dates", message: `${name} allows up to ${fmtNum(maxCap)} days in one request. This one is ${fmtNum(total)}.` });
  if (r.maxRequestsPerMonth !== null && v.requestsThisMonth >= r.maxRequestsPerMonth) errors.push({ code: "PER_MONTH", field: "type", message: `You can apply ${name} ${r.maxRequestsPerMonth} time${r.maxRequestsPerMonth === 1 ? "" : "s"} a month.` });

  // Notice and back-dating
  const ahead = diffDays(v.today, v.from);
  if (r.noticeDays > 0 && ahead >= 0 && (r.noticeAppliesAboveDays === null || total > r.noticeAppliesAboveDays) && ahead < r.noticeDays) {
    const issue: Issue = { code: "NOTICE", field: "dates", overridable: true, message: r.noticeAppliesAboveDays !== null ? `${name} over ${fmtNum(r.noticeAppliesAboveDays)} days needs ${r.noticeDays} days' notice. The earliest start is ${fmtDate(addDays(v.today, r.noticeDays))}.` : `${name} needs ${r.noticeDays} day${r.noticeDays === 1 ? "" : "s"}' notice. The earliest start is ${fmtDate(addDays(v.today, r.noticeDays))}.` };
    (v.hrOverride ? warnings : errors).push(issue);
  }
  if (ahead < 0) {
    const back = -ahead;
    const postFactoOk = r.postFactoDays !== null && diffDays(v.to < v.today ? v.to : v.today, v.today) <= r.postFactoDays;
    if (back > r.backdateDays && !postFactoOk) {
      const issue: Issue = { code: "BACKDATE", field: "dates", overridable: true, message: r.postFactoDays !== null ? `${name} can be applied up to ${r.postFactoDays} days after you're back. Ask HR to apply it for you.` : `${name} can be back-dated up to ${r.backdateDays} day${r.backdateDays === 1 ? "" : "s"}. Ask HR to apply it for you.` };
      (v.hrOverride ? warnings : errors).push(issue);
    }
  }

  // Reason and document
  if (r.reasonRequired && !(v.reason && v.reason.trim().length >= 2)) errors.push({ code: "REASON", field: "reason", message: `Add a reason for ${name.toLowerCase()}.` });
  const docRequired = r.docRequiredAlways || (r.docRequiredAboveDays !== null && total > r.docRequiredAboveDays);
  let docDueDate: ISODate | null = null;
  if (docRequired && !v.hasDocument) {
    docDueDate = addDays(v.today > v.to ? v.today : v.today, r.docGraceDays);
    warnings.push({ code: "DOC_DUE", field: "document", message: r.docRequiredAlways ? `A supporting document is needed. You can submit now and upload it by ${fmtDate(docDueDate)}.` : `More than ${fmtNum(r.docRequiredAboveDays!)} days needs a document (e.g. medical certificate). You can submit now and upload it by ${fmtDate(docDueDate)}.` });
  }

  // Overlap with another request
  for (const o of v.overlaps) {
    const clash = o.portion === "FULL" || v.days.lines.some((l) => l.date === o.date && l.countedDays > 0 && (l.portion === "FULL" || l.portion === o.portion));
    if (clash) {
      errors.push({ code: "OVERLAP", field: "dates", requestId: o.requestId, message: `These dates overlap your ${o.typeName.toLowerCase()} request (${o.status.toLowerCase()}) on ${fmtDayMonth(o.date)}.` });
      break;
    }
  }

  // Clubbing
  for (const a of v.adjacent) {
    if (r.cannotClubWith.includes(a.leaveTypeId)) {
      errors.push({ code: "CLUBBING", field: "type", message: `${name} can't sit next to ${a.typeName.toLowerCase()} (${fmtDayMonth(a.date)}). Pick another type or other dates.` });
      break;
    }
  }

  // Already present
  const full = v.days.lines.filter((l) => l.countedDays === 1 && v.punchedDates.includes(l.date));
  if (full.length) errors.push({ code: "PRESENT", field: "dates", message: `You were present on ${fmtDayMonth(full[0].date)}. Apply a half day if you left early.` });

  // Optional holiday
  if (v.type.category === "OPTIONAL_HOLIDAY") {
    const oh = v.optionalHoliday;
    if (multi || !oh?.listed) errors.push({ code: "OH_DATE", field: "dates", message: "Pick one date from your optional holiday list." });
    else if (oh.picked >= oh.quota) errors.push({ code: "OH_QUOTA", field: "type", message: `You've picked ${oh.picked} of ${oh.quota} optional holidays this year.` });
  }

  // Balance
  let balanceAfter: number | null = null;
  let usesUpcoming = false;
  let split: ValidateResult["split"] = null;
  if (v.balance) {
    balanceAfter = Math.round((v.balance.available - total) * 100) / 100;
    const floor = -r.advanceAllowedDays;
    if (balanceAfter < floor) {
      const up = v.upcomingCredit;
      if (r.useUpcomingAccrual && up && balanceAfter + up.days >= floor && up.date <= addDays(v.to, 366)) {
        usesUpcoming = true;
        info.push(`Uses ${fmtNum(Math.min(up.days, -balanceAfter))} day${-balanceAfter === 1 ? "" : "s"} you'll get on ${fmtDayMonth(up.date)}`);
      } else {
        const paid = Math.max(0, floorHalf(v.balance.available + r.advanceAllowedDays));
        if (v.lopTypeAvailable && v.type.isPaid) split = { paidDays: paid, lopDays: Math.round((total - paid) * 10) / 10 };
        errors.push({ code: "BALANCE", field: "balance", message: paid > 0 ? `You have ${fmtNum(paid)} ${name.toLowerCase()} left, ${fmtNum(total - paid)} short for these dates.` : `You have no ${name.toLowerCase()} left for these dates.` });
      }
    } else if (balanceAfter < 0) {
      info.push(`Goes ${fmtNum(-balanceAfter)} below zero (advance allowed up to ${fmtNum(r.advanceAllowedDays)})`);
    }
  }

  if (v.days.sandwichDays) info.push(`${v.days.sandwichDays} weekly off/holiday day${v.days.sandwichDays === 1 ? "" : "s"} inside the range count as leave (sandwich rule)`);

  return { errors, warnings, info, docRequired, docDueDate, balanceAfter, usesUpcoming, split };
}
