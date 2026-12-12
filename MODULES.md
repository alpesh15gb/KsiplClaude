# Module conventions

How module threads build inside this app without stepping on each other or on
the core. Read this before your first change. The integrator (the foundation
thread) owns everything this file calls **core**, generates every migration, and
registers new modules.

Modules today: **leave** (Leave & holidays), **tasks** (Tasks & timesheets,
supervisor work allotment), **attendance** (attendance, team attendance, shifts &
rosters, devices & punching; mounts `packages/attendance-engine`), **payroll**
(salary structures, runs, payslips, statutory returns; vendors `packages/payroll-engine`
into `src/lib/payroll/engine/`). Each is already
registered, with empty placeholder files you fill in.

## 1. What you own

For a module with key `<m>` (`leave`, `tasks`, `attendance`, `payroll`):

| Area | Path |
|---|---|
| Database models | `prisma/schema/<m>.prisma` |
| Screens | `src/app/(app)/<m>/` (plus the extra routes listed below) |
| Business logic | `src/lib/services/<m>/` |
| Components | `src/components/<m>/` |
| JSON API | `src/app/api/v1/<m>/` |
| Types shared with the mobile app | `src/shared/<m>.ts` |
| Menu, permissions, page guards, quick actions | `src/lib/modules/<m>.ts` |
| Approval side effects | `src/lib/services/<m>/approval-hooks.ts` |
| Demo data | `prisma/seed-modules/<m>.ts` |
| Tests | `tests/<m>/*.test.ts` |
| API notes | `docs/api/<m>.md` |

Extra routes per module:

- **tasks**: `src/app/(app)/tasks/`, `src/app/(app)/timesheets/`. The supervisor's
  done/pending report lives under `/tasks` (e.g. `/tasks/report`); the mobile "+"
  sheet links **Assign task** to `/tasks/assign`.
- **attendance**: `src/app/(app)/attendance/`, `src/app/(app)/team/attendance/`,
  `src/app/(app)/shifts/`, `src/app/(app)/devices/`, `src/app/api/integrations/`,
  `src/app/api/v1/attendance/`, `src/app/api/v1/shifts/`, `src/app/api/v1/me/shift/`.
  It also takes over what the foundation built for it: `prisma/schema/attendance.prisma`,
  `prisma/schema/shifts.prisma`, `src/lib/attendance/`, `src/lib/services/{devices,
  employee-attendance,shifts,shifts-core,shifts-plans}.ts`, `src/components/shifts/`,
  `src/components/org/branches-geofences.tsx`, `src/components/people/attendance-card.tsx`,
  `src/shared/{attendance,shifts}.ts`, `tests/shifts-roster.test.ts`.
  The webhook route answers 503 `ENGINE_NOT_CONNECTED` until the engine is mounted;
  `src/lib/attendance/engine.ts` is the seam. The day recompute after a punch
  approval is queued inside `decideApproval` today; move it into
  `src/lib/services/attendance/approval-hooks.ts`.
- **leave**: `src/app/(app)/leave/` (holiday calendar included).
- **payroll**: `src/app/(app)/payroll/`, `src/lib/payroll/` (vendored engine). The
  Payroll settings screen (`/organization/payroll`, `src/lib/services/payroll-settings.ts`,
  `prisma/schema/payroll_settings.prisma`) stays core for now; ask before changing it.
  Home cards: build them in `src/components/payroll/home-cards.tsx`; the integrator
  swaps them in for the placeholder on Home.

Don't edit another module's files. If you need something from one, ask through
the coordinator.

## 2. Core (integrator-owned, don't edit)

`prisma/schema/{schema,auth,org,employee,approvals,payroll_settings}.prisma`,
`prisma/schema/migrations/`, `prisma/seed.ts`, `prisma/seed-modules/{index,types}.ts`,
`src/app/(app)/layout.tsx`, `src/app/layout.tsx`, `src/components/layout/`,
`src/components/ui/`, `src/lib/{nav,rbac,db,crypto,utils}.ts`, `src/lib/auth/`,
`src/lib/api/`, `src/lib/modules/{index,define}.ts`, `src/lib/approvals/hooks.ts`,
`src/lib/services/approvals.ts`, `src/proxy.ts`, `src/shared/{index,roles,schemas,client}.ts`,
`package.json`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, `.env.example`.

The few allowed one-line exceptions are listed where they apply below (back-relations,
`src/shared/index.ts`, the attendance engine dependency, icons). For anything else
in core (a new shared UI component, a Home card, a field on Employee), ask the
coordinator; the integrator adds it.

## 3. Database

- Put your models and enums in `prisma/schema/<m>.prisma`. Prefix every model and
  enum with the module so names never collide: `LeaveType`, `LeaveRequest`,
  `LeaveRequestStatus`, `Task`, `TaskStatus`, `Timesheet`, `AttendanceDay`.
- Every table has `tenantId String` and an index that starts with it. Money is
  integer paise (`Int`/`BigInt`, suffix `Paise`). Dates without time are
  `@db.Date`. Times of day are `"HH:mm"` strings. IST wall-clock values are stored
  as-is and named `…Local`.
- You may relate to core models (`Employee`, `Tenant`, `Branch`, `Department`,
  `Project`, `User`). Prisma needs the opposite field on the core model: add it as
  **one line** at the end of that model, below the comment
  `// ── module back-relations ──` (add the comment if it isn't there yet), e.g.
  `leaveRequests LeaveRequest[]`. That is the only edit allowed in core schema files.
  Re-read the file just before the edit, keep it to that line, and read it back
  ten seconds later in case another thread wrote at the same moment.
- **Never create migrations.** Locally run `npm run db:push` against your own
  database. The integrator generates one migration per module when merging.
- Never edit `prisma/schema/migrations/`.

## 4. Menu, permissions and page guards

`src/lib/modules/<m>.ts` is the only place your module touches navigation and
access. It is registered in `src/lib/modules/index.ts` already.

```ts
export const leaveModule = defineModule({
  key: "leave",
  label: "Leave & holidays",
  permissions: [
    { key: "leave.policy.manage", label: "Create and change leave types and rules", roles: ["HR_ADMIN"] },
  ],
  grants: [{ role: "MANAGER", permissions: ["leave.team"] }], // extra core permissions, rarely needed
  nav: [{ group: "Workforce", href: "/leave", label: "Leave", icon: "plane", any: ["leave.self", "leave.all"], after: "/attendance" }],
  routes: [{ prefix: "/leave/policies", any: ["leave.policy.manage"] }],
  quickActions: [{ href: "/leave", label: "Apply leave", icon: "plane", permission: "leave.self", module: "leave" }],
  apiLive: true,            // flip when your /api/v1 endpoints ship; mobile stops showing "coming soon"
  liveScreens: ["/leave"],  // web paths whose data the API serves
  endpoints: ["GET /api/v1/leave/balances", "POST /api/v1/leave/requests"],
});
```

- New permission keys are typed: once declared, `can(ctx.roles, "leave.policy.manage")`
  and `requirePermission("leave.policy.manage")` type-check everywhere. Name them
  `<m>.<thing>`. Core permissions already exist for your module (`leave.self/team/all/manage`,
  `tasks.self/assign/viewAll`, `timesheet.self/team`, `attendance.self/team/all/manage`,
  `devices.manage`); use those first.
- Remove `stub: true` from your nav entries when your screen is real.
- Nav groups: `main`, `Team`, `Workforce`, `Insights`, `Setup`. `after` is the href
  to insert after. Icons are lucide names that must exist in
  `src/components/layout/icons.tsx`; if yours is missing, adding one entry there is allowed.
- Mobile bottom tabs stay core. They already point at `/leave`, `/tasks`, `/team`.
- Supervisor scope: `ctx.actor.directIds` are direct reports, `ctx.actor.teamIds`
  is everyone below (when the company allows it). MD and HR use the `*.all`
  permissions. Never compute your own hierarchy.

## 5. Services, screens and API

- Business logic is a function `(ctx: AppContext, input) => Promise<Result<T>>` in
  `src/lib/services/<m>/`: check the permission, scope every query to
  `ctx.tenant.id`, validate input with zod, write `audit(ctx, "<m>.<verb>", entity, id, {before, after})`
  on every change, return `ok(...)`/`fail(...)` from `@/lib/services/org-common`.
  See `src/lib/services/shifts.ts` and `src/lib/services/approvals.ts`.
- Screens are server components in `src/app/(app)/<m>/` that start with
  `const ctx = await requirePermission(...)`, or `await requireRoute("/<m>/…")` to apply
  the `routes` rule from your module file (pages are not guarded otherwise), and call your services; mutations are
  server actions in `actions.ts` that call the same services. Follow
  `/mnt/project-files/hrms/docs/ui-guide.md`: use `src/components/ui/*`, plain
  English, one primary action per screen, every screen works at 360 px wide,
  Indian formats (₹ with lakh grouping, DD MMM YYYY, IST).
- API routes use `authed(permission, handler)` from `@/lib/api/auth` and
  `ok()`/`ApiError` from `@/lib/api/http` (see `src/app/api/v1/shifts/route.ts`).
  Put request/response types in `src/shared/<m>.ts`; adding one line
  `export * from "./<m>";` to `src/shared/index.ts` is allowed. Write the endpoint
  notes in `docs/api/<m>.md` and list them in `endpoints` in your module file.

## 6. Approvals

Leave requests, regularisations, timesheets and task sign-offs all use the core
`ApprovalRequest`/`ApprovalStep` tables with `module: "<m>"`, a `requestType`
(e.g. `LEAVE`, `REGULARISATION`, `TIMESHEET`) and `entityType`/`entityId` pointing
at your row. Steps are approvers by employee id; steps with the same `order` run
in parallel. Create the request and steps in the same transaction as your row
(example: `src/lib/attendance/mobile-punch.ts`). The core Approvals inbox lists
and decides them; when a request reaches a final status, `decideApproval` calls
your `approvalHooks.onDecided(tx, request)` in the same transaction, so update
balances or statuses there. `message()` lets you word the approver's confirmation.

## 7. Demo data

Fill in `prisma/seed-modules/<m>.ts`. `wipe(prisma)` deletes your rows (children
first) and runs before the core wipe; `seed(ctx)` runs after the core seed and gets
`ctx.tenantId`, `ctx.emp.<key>`, `ctx.users.<key>`, `ctx.dept.<code>`,
`ctx.branch.<code>`, `ctx.project.<code>`. The people and keys are in
`prisma/seed.ts` (e.g. `deepa` is a QS supervisor, `arjun` reports to her,
`sunil` manages site staff `mahesh`/`santosh`/`lata`). Make the demo tell a story
a person can click through: some approved, some pending, some overdue.
Run with `npm run db:seed`.

## 8. Tests

Put tests in `tests/<m>/`. Pure logic gets plain unit tests; service tests use the
test database through `tests/helpers/db.ts` (see `tests/hierarchy.test.ts`).
Test files run one after another against `hrms_test`, so clean up what you create.

## 9. Working in the shared folder

This folder (`/mnt/project-files/hrms/app/`) is shared by several threads at once.

- Edit only your own files here. Re-read a file just before changing it, keep edits
  small, and read it back about ten seconds later; if another write replaced yours,
  apply it again.
- Don't install packages, build or run the app inside the shared folder (a shared
  `node_modules` or `.next` would collide). Copy it to your own disk and work there:
  ```sh
  mkdir -p ~/work && rsync -a --delete --exclude node_modules --exclude .next --exclude .env \
    /mnt/project-files/hrms/app/ ~/work/hrms-app/
  cd ~/work/hrms-app && npm ci && cp .env.example .env   # fill DATABASE_URL, FIELD_ENCRYPTION_KEY
  npm run db:push && npm run db:seed && npm run dev
  ```
  Then copy only your own files back.
- Don't add npm packages. If you truly need one, ask the coordinator.
  Exception: the attendance thread may add the one dependency line for
  `packages/attendance-engine` to `package.json` (e.g.
  `"@hrms/attendance-engine": "file:../packages/attendance-engine"`) and say so in its report.
- Never put secrets, real employee data or the eBioServer manuals' text in the repo.

## 10. Done means

- `npx tsc --noEmit` is clean, `npm test` passes, `npx prisma validate` passes.
- Your screens were opened for each role that should see them (and refused for
  roles that shouldn't), on a narrow and a wide window.
- Your report lists every file you changed outside your own folders (back-relation
  lines, `src/shared/index.ts`, icons, `package.json`) and every new model, so the
  integrator can write the migration.
