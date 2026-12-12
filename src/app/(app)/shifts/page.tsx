import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { canManageShifts, listRotations, listShifts, listWeeklyOffPatterns, SHIFT_VIEW_PERMS } from "@/lib/services/shifts";
import { currentPlanSummary, getRosterWeek, getShiftLookups } from "@/lib/services/shifts-plans";
import { ShiftsTabs } from "@/components/shifts/shifts-tabs";

export const metadata = { title: "Shifts & rosters" };

const MANAGE_TABS = ["shifts", "weekly-offs", "rotations", "assign", "roster"] as const;
const VIEW_TABS = ["roster", "shifts"] as const;

type Search = { tab?: string; week?: string; branch?: string; dept?: string; q?: string; page?: string };

export default async function ShiftsPage({ searchParams }: { searchParams: Promise<Search> }) {
  // HR manages; MD / Payroll (attendance.all) and supervisors (attendance.team, their team only) view.
  const ctx = await requirePermission([...SHIFT_VIEW_PERMS]);
  const sp = await searchParams;
  const manage = canManageShifts(ctx);
  const tabs: readonly string[] = manage ? MANAGE_TABS : VIEW_TABS;
  const initialTab = tabs.includes(sp.tab ?? "") ? (sp.tab as string) : tabs[0];

  const [shifts, roster, lookups, patterns, rotations, planSummary] = await Promise.all([
    listShifts(ctx),
    getRosterWeek(ctx, {
      start: sp.week,
      branchId: sp.branch?.slice(0, 40) || undefined,
      departmentId: sp.dept?.slice(0, 40) || undefined,
      q: sp.q?.slice(0, 60) || undefined,
      page: Math.min(1000, Math.max(1, Math.floor(Number(sp.page)) || 1)),
    }),
    getShiftLookups(ctx),
    manage ? listWeeklyOffPatterns(ctx) : Promise.resolve([]),
    manage ? listRotations(ctx) : Promise.resolve([]),
    manage ? currentPlanSummary(ctx) : Promise.resolve({ rows: [], withoutPlan: 0 }),
  ]);
  if (!roster.ok) throw new Error(roster.error);

  return (
    <div>
      <PageHeader
        title="Shifts & rosters"
        description={
          manage
            ? "Set up shifts and weekly offs, assign them to people, and change single days on the roster."
            : roster.data.teamOnly
              ? "Your team's shifts for the week. HR makes changes."
              : "Everyone's shifts for the week. HR makes changes."
        }
      />
      <ShiftsTabs
        initialTab={initialTab}
        canManage={manage}
        shifts={shifts}
        patterns={patterns}
        rotations={rotations}
        lookups={lookups}
        planSummary={planSummary}
        roster={roster.data}
        filters={{ week: roster.data.weekStart, branch: sp.branch ?? "", dept: sp.dept ?? "", q: sp.q ?? "" }}
      />
    </div>
  );
}
