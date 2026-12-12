// Headcount report (spec §11.4 People: Headcount, Joiners and leavers, Attrition).
import "server-only";
import type { AppContext } from "@/lib/auth/session";
import { stateName } from "@/lib/constants/india";
import { addDaysIso, fmtCount, fmtDate, fmtRange, istToday, pct, peopleInScope, scopeLabel, type Person, type ReportAccess } from "./common";
import type { ReportData, ReportFilters, ReportRow, ReportTable } from "./types";

type Counts = { headcount: number; men: number; women: number; other: number; joined: number; left: number; opening: number };

const blank = (): Counts => ({ headcount: 0, men: 0, women: 0, other: 0, joined: 0, left: 0, opening: 0 });

/** Employed on that day: joined by then and not past the last working day. */
export function activeOn(p: Pick<Person, "joined" | "exited" | "status">, day: string): boolean {
  if (p.status === "EXITED" && !p.exited) return false;
  return (!p.joined || p.joined <= day) && (!p.exited || p.exited >= day);
}

/** Leavers ÷ average of opening and closing headcount, as a percentage (one decimal). */
export function attritionPct(left: number, opening: number, closing: number): number | null {
  return pct(left, (opening + closing) / 2);
}

export async function headcountReport(ctx: AppContext, a: ReportAccess, f: ReportFilters): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const today = istToday();
  const asOn = f.to < today ? f.to : today;
  const dayBefore = addDaysIso(f.from, -1);
  const people = await peopleInScope(ctx, a, f, { from: dayBefore, to: f.to });

  const groups = {
    branch: new Map<string, Counts & { state: string | null }>(),
    department: new Map<string, Counts>(),
    designation: new Map<string, Counts & { level: number }>(),
    state: new Map<string, Counts>(),
  };
  const total = blank();
  const events: ReportRow[] = [];

  for (const p of people) {
    const closing = activeOn(p, asOn);
    const opening = activeOn(p, dayBefore);
    const joined = !!p.joined && p.joined >= f.from && p.joined <= f.to;
    const left = !!p.exited && p.exited >= f.from && p.exited <= asOn;
    if (!closing && !opening && !joined && !left) continue;
    const bump = (c: Counts) => {
      if (closing) {
        c.headcount++;
        if (p.gender === "MALE") c.men++;
        else if (p.gender === "FEMALE") c.women++;
        else c.other++;
      }
      if (opening) c.opening++;
      if (joined) c.joined++;
      if (left) c.left++;
    };
    bump(total);
    const get = <C extends Counts>(m: Map<string, C>, k: string, init: () => C) => {
      let c = m.get(k);
      if (!c) m.set(k, (c = init()));
      return c;
    };
    bump(get(groups.branch, p.branch ?? "No branch", () => ({ ...blank(), state: p.stateCode })));
    bump(get(groups.department, p.department ?? "No department", blank));
    bump(get(groups.designation, p.designation ?? "No designation", () => ({ ...blank(), level: p.designationLevel ?? 999 })));
    bump(get(groups.state, p.stateCode ? stateName(p.stateCode) : "Not set", blank));
    const base = { name: p.name, code: p.code, department: p.department, branch: p.branch, designation: p.designation, type: p.employmentType };
    if (joined) events.push({ ...base, event: "Joined", date: p.joined });
    if (left) events.push({ ...base, event: "Left", date: p.exited });
  }
  events.sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(x.name).localeCompare(String(y.name)));

  const countCols = [
    { key: "headcount", label: "Headcount", kind: "int" as const },
    { key: "men", label: "Men", kind: "int" as const },
    { key: "women", label: "Women", kind: "int" as const },
    { key: "other", label: "Other or not given", kind: "int" as const, wide: true },
    { key: "joined", label: "Joined", kind: "int" as const },
    { key: "left", label: "Left", kind: "int" as const },
    { key: "attrition", label: "Attrition %", kind: "percent" as const },
  ];
  const rowOf = (label: string, c: Counts, extra: ReportRow = {}): ReportRow => ({
    group: label,
    ...extra,
    headcount: c.headcount,
    men: c.men,
    women: c.women,
    other: c.other,
    joined: c.joined,
    left: c.left,
    attrition: attritionPct(c.left, c.opening, c.headcount),
  });
  const totals = rowOf("Total", total);
  const byCount = <C extends Counts>(m: Map<string, C>) => [...m.entries()].sort((x, y) => y[1].headcount - x[1].headcount || x[0].localeCompare(y[0]));
  const empty = "No one in this group for these filters.";

  const tables: ReportTable[] = [
    {
      key: "branch",
      title: "By branch",
      columns: [{ key: "group", label: "Branch", sub: { key: "state", label: "State" } }, ...countCols],
      rows: byCount(groups.branch).map(([k, c]) => rowOf(k, c, { state: c.state ? stateName(c.state) : null })),
      totals,
      empty,
    },
    {
      key: "department",
      title: "By department",
      columns: [{ key: "group", label: "Department" }, ...countCols],
      rows: byCount(groups.department).map(([k, c]) => rowOf(k, c)),
      totals,
      empty,
    },
    {
      key: "designation",
      title: "By designation",
      description: "Senior designations first.",
      columns: [{ key: "group", label: "Designation" }, ...countCols],
      rows: [...groups.designation.entries()].sort((x, y) => x[1].level - y[1].level || x[0].localeCompare(y[0])).map(([k, c]) => rowOf(k, c)),
      totals,
      empty,
    },
    {
      key: "state",
      title: "By state",
      columns: [{ key: "group", label: "State" }, ...countCols],
      rows: byCount(groups.state).map(([k, c]) => rowOf(k, c)),
      totals,
      empty,
    },
    {
      key: "movements",
      title: "Joiners and exits",
      description: "Newest first. The date is the joining date or the last working day.",
      columns: [
        { key: "name", label: "Employee", sub: { key: "code", label: "Employee code" } },
        { key: "event", label: "Joined or left" },
        { key: "date", label: "Date", kind: "date" },
        { key: "department", label: "Department" },
        { key: "branch", label: "Branch", wide: true },
        { key: "designation", label: "Designation", wide: true },
        { key: "type", label: "Employment type", wide: true },
      ],
      rows: events,
      empty: `No one joined or left between ${fmtRange(f.from, f.to)}.`,
    },
  ];

  const attr = attritionPct(total.left, total.opening, total.headcount);
  const genderKnown = total.men + total.women;
  return {
    periodLabel: fmtRange(f.from, f.to),
    scopeLabel: scopeLabel(a, total.headcount),
    tiles: [
      { label: `Headcount on ${fmtDate(asOn)}`, value: fmtCount(total.headcount), hint: `${fmtCount(total.opening)} at the start of the period`, tone: "primary" },
      { label: "Joined", value: fmtCount(total.joined), hint: "In the period", tone: total.joined ? "success" : undefined },
      { label: "Left", value: fmtCount(total.left), hint: "Last working day in the period", tone: total.left ? "warning" : undefined },
      { label: "Attrition", value: attr === null ? "—" : `${attr}%`, hint: "Leavers ÷ average headcount" },
      {
        label: "Gender split",
        value: genderKnown ? `${Math.round((total.men / genderKnown) * 100)}% men` : "—",
        hint: genderKnown ? `${Math.round((total.women / genderKnown) * 100)}% women${total.other ? ` · ${total.other} not given` : ""}` : "Gender isn't recorded yet",
      },
    ],
    tables,
    notes: f.to > today ? [`Headcount and exits are counted up to today, ${fmtDate(today)}.`] : [],
  };
}
