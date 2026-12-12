// URL state of the Team attendance screen, shared by the server page and the client filter bar.
export type TeamFilters = {
  tab: "today" | "muster";
  date: string;
  month: string;
  branch: string;
  dept: string;
  q: string;
  show: string;
  page: number;
};
export type Lookup = { id: string; name: string };

export function hrefFor(f: TeamFilters, patch: Partial<TeamFilters> = {}) {
  const n = { ...f, page: 1, ...patch };
  const sp = new URLSearchParams();
  sp.set("tab", n.tab);
  if (n.tab === "today" && n.date) sp.set("date", n.date);
  if (n.tab === "muster" && n.month) sp.set("month", n.month);
  if (n.branch) sp.set("branch", n.branch);
  if (n.dept) sp.set("dept", n.dept);
  if (n.q) sp.set("q", n.q);
  if (n.tab === "muster" && n.show) sp.set("show", n.show);
  if (n.page > 1) sp.set("page", String(n.page));
  return `?${sp.toString()}`;
}

export const SHOW_OPTIONS = [
  { value: "", label: "Everyone" },
  { value: "mp", label: "With missed punches" },
  { value: "absent", label: "With absences" },
  { value: "late", label: "Late at least once" },
  { value: "pending", label: "With fixes waiting" },
];
