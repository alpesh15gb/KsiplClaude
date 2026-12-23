# HRMS (web app and API)

HR software for an Indian company with many branches: people, organisation,
reporting hierarchy, roles and access, devices and phone punching, shifts,
approvals, and the JSON API the mobile app uses. Attendance, leave, tasks and
timesheets, and payroll are built as modules on top of that core (see
[MODULES.md](MODULES.md)); assets and company-wide reports are still to come.

The product spec and UI guide live outside this folder, in
`/mnt/project-files/hrms/docs/` (`spec.md`, `ui-guide.md`,
`attendance-integration.md`, `payroll-rules.md`).

## Stack

| Part | Choice | Why |
|---|---|---|
| Web app and API | Next.js 16 (App Router), React 19, TypeScript | One codebase for server-rendered screens, server actions and `/api/v1` |
| Database | PostgreSQL 16 with Prisma 6 (multi-file schema in `prisma/schema/`) | Typed queries, migrations, recursive queries for the hierarchy |
| UI | Tailwind CSS 4, Radix primitives, lucide icons, sonner toasts | Accessible building blocks, hand-styled to `ui-guide.md` |
| Forms and validation | zod, react-hook-form | One schema shared by forms, server actions and the API |
| Tests | Vitest against a separate test database | Real SQL for permission and hierarchy rules |

Differences from the spec, on purpose:

- **Sign-in** uses our own database sessions (one opaque token, stored hashed)
  instead of Auth.js. The web app keeps it in an http-only cookie and the mobile
  app sends it as `Authorization: Bearer`. Sessions last 30 days from last use; 5
  wrong passwords lock the account for 15 minutes. Phone OTP is stubbed (the code
  prints to the server log in development) until an SMS provider is picked.
- **Tenant = company.** One company with several legal entities and many branches.
  Every table carries `tenantId`, so more companies can be added later.
- **Machine ID** history lives in `EmployeeBiometricIdentity`; `Employee.biometricCode`
  is kept as a quick copy of the current Machine ID.
- PAN and bank account numbers are encrypted at rest (AES-256-GCM); Aadhaar is
  stored as the last 4 digits only.

## Run it locally

You need Node 20+ and PostgreSQL 16.

```sh
npm ci
cp .env.example .env
# Set DATABASE_URL and TEST_DATABASE_URL, and FIELD_ENCRYPTION_KEY (openssl rand -hex 32).
npm run db:deploy     # create the tables
npm run db:seed       # demo company (wipes and re-creates demo data)
npm run dev           # http://localhost:3000
```

Checks:

```sh
npm run typecheck
npm test              # uses TEST_DATABASE_URL, never the dev database
npx prisma validate
```

New tables during development: change the schema files and run `npm run db:push`.
Only the integrator creates migrations (`npm run db:migrate`).

Don't deploy this publicly yet: OTP is stubbed and the demo seed uses one shared password.

## Demo company

Shree Infra Consultants: a quantity-surveying and construction consultancy with
two legal entities (Maharashtra and Gujarat), six branches and sites, 38 employees
and 16 logins. The chain MD > department heads > supervisors > staff is sample
data; HR can set any levels.

Every demo login uses the password **Demo@1234**.

| Login | What they see |
|---|---|
| anil.mehta@shreeinfra.in | Managing Director |
| priya.nair@shreeinfra.in | HR Admin |
| neha.kulkarni@shreeinfra.in | HR Admin who can't see pay |
| kavita.joshi@shreeinfra.in | Payroll Admin |
| rakesh@bansalassociates.in | External auditor (read-only, no employee record) |
| ravi.kumar@shreeinfra.in | QS head, manager of managers |
| deepa.iyer@shreeinfra.in | QS supervisor |
| arjun.deshmukh@shreeinfra.in | Employee |
| sunil.patil@shreeinfra.in | Projects head, has a phone punch from outside a site waiting for approval |
| mahesh.jadhav@shreeinfra.in | Site supervisor at a site that allows phone punching |

## What works today

- **Sign-in**: email or phone and password, lockout, forced password change for
  temporary passwords, signed-in devices you can sign out of, exited staff blocked.
- **Roles and access**: MD, HR Admin, Payroll Admin, Auditor, plus Supervisor and
  Employee worked out from the hierarchy. Extra access grants (for example "Ravi can
  approve timesheets for Planning & Billing"), a "who can see what" view, salary
  visibility switch, masked sensitive fields, and an audit log of every change.
- **Organisation and masters**: company profile, legal entities with PF/ESI/PT/LWF
  registrations, branches and sites with geofences, departments, designations,
  grades, cost centres, projects, employment types, exit reasons, and a setup checklist.
- **People**: directory, three-step add form with Indian fields (PAN, Aadhaar last 4,
  UAN, ESI, bank, emergency contacts), profile, edit, masked CSV export, My profile.
  Employee ID and Machine ID are separate fields; Machine ID history is kept.
  Profile photos: HR takes one with the phone camera, picks a file, or uses a recent
  punch selfie; People > Photos uploads many at once, matched by file name (employee
  code or Machine ID, e.g. `EMP0012.jpg`). Photos are stored in the database.
- **Hierarchy**: change manager, move a whole team, schedule a change for a future
  date, checks for loops and gaps, history, and an org chart.
- **My team**: supervisors see direct reports by default and can switch to everyone
  below them; MD and HR pick any department.
- **Devices and punching**: eBioServer connections (address and API user stored as
  secrets and never shown back), webhook address, devices list, punches that match
  no one (link them to a person), sync log. Phone punching per branch or per person,
  assigned punch locations, auto-approved inside the location; outside it goes to
  the manager and HR (either one, or both, as HR chooses).
- **Shifts**: shifts, weekly-off patterns, rotations, assignment and a roster view.
- **Approvals**: one inbox with a count in the menu; decide from the card.
- **Payroll settings**: PF wage basis and options, ESI coverage periods, state rules,
  and the five points waiting for the CA's confirmation.
- **Attendance** (module): my attendance and team attendance by day, regularisation
  requests with approval, phone punches with location and selfie (the selfie shows
  on the approval card), eBioServer punches through the attendance engine, shift
  changes that recalculate the affected days, alerts, the monthly summary that
  payroll reads, period locks, and attendance settings. Attendance > Reports gives
  daily (a day, a week or a month), weekly, monthly muster, late and early, absent,
  missed punch, overtime, site summary, payroll summary and raw punches, each as a
  coloured Excel file, CSV, or an A4 page to print or save as PDF; plus a monthly
  photo sheet, one page per person with their photo and a calendar of the month.
  Supervisors get the attendance reports for their own team.
- **Leave and holidays** (module): balances, apply with a working-day count,
  approvals, team calendar, comp-off, holiday calendars with optional holidays,
  year-end carry-forward and encashment, reports and leave settings.
- **Tasks and timesheets** (module): supervisors allot work, staff post updates,
  the done/pending report by person and team with roll-ups, and weekly timesheets
  with team approval.
- **Payroll** (module): salary structures, each person's salary, monthly runs with
  MD approval, payslips with PDF, tax declarations and TDS, PF/ESI/PT/LWF returns and
  bank files, and opening balances for go-live. People without salary access (and
  the auditor, for individual salaries) don't see amounts.
- **Assets** (module): asset register with categories, issue and return with
  condition and history, employee requests with approval, "My assets", what a
  supervisor's team holds, and the asset list on each person's profile.
- **Reports** (module): one page with headcount, attendance, leave, payroll and
  task reports, filters (dates or month, legal entity, branch, department,
  employment type, status), and Excel or CSV download. Supervisors see their
  team; the salary register only opens for people with salary access. The same
  reports and downloads are on the mobile API (`docs/api/reports.md`).
- **My team**: each person's attendance today and their work done and pending
  for today.
- **Home**: cards by role with live data: today's punches, company attendance
  today, work allotted and who's out for supervisors, the latest payroll run,
  my tasks, my payslip, my assets and the next holidays.
- **Scheduled jobs**: built in, see below.
- **JSON API `/api/v1`** for the mobile app: sign-in, OTP, sessions, me, profile,
  employees, team, org chart, masters, modules, shifts, approvals, punch settings,
  phone punch, plus each module's endpoints (attendance, leave, tasks, timesheets,
  payroll, assets, reports). `GET /api/v1` lists every endpoint; details in
  `docs/api-v1.md` and `docs/api/<module>.md`.

## Scheduled jobs

The app runs its own background jobs once a minute, so a server needs nothing
extra: start it with `npm run build && npm start` and they run.

| Job | When | What it does |
| --- | --- | --- |
| attendance-recompute | every minute | works out the days whose punches, leave or shifts changed |
| attendance-health | every 10 minutes | marks silent biometric machines and relays, alerts HR |
| missed-punches | each connection's own interval (Devices screen) | asks eBioServer for punches its live push didn't deliver: today and yesterday, and the last 7 days once a night. Only for connections this server reaches directly |
| tasks | every 5 minutes | recurring tasks, overdue reminders, end-of-day and MD summaries |
| nightly | once a day after 02:00 IST | rechecks the last 7 days, deletes unused punch selfies, expires old comp-offs |

How it works: `src/instrumentation.ts` starts a timer when the server boots, and the
timer calls the server's own `POST /api/integrations/jobs/tick` with a key made for
that process. A database lock lets only one tick run at a time, so running two or
more app servers is safe. Every job can be repeated without harm.

- `JOBS_SCHEDULER` unset: on with `npm start`, off with `npm run dev`.
  Set `JOBS_SCHEDULER=internal` to try it in development.
- Behind a load balancer or on a platform that stops idle servers, set
  `JOBS_SCHEDULER=off` and call the tick from outside every minute instead:
  set `JOBS_SECRET` (`openssl rand -hex 32`) and use `deploy/run-jobs.sh` with
  `deploy/hrms-jobs.cron` or `deploy/hrms-jobs.service` plus `.timer`.
  By hand: `curl -X POST -H "Authorization: Bearer $JOBS_SECRET" https://<host>/api/integrations/jobs/tick`.
- `?job=nightly` (or any job name, comma-separated) runs just those jobs now.
- If the app is not on port 3000, set `PORT`, or `JOBS_BASE_URL` to the address
  it answers on from the same machine.

## Not done yet

- Punch selfies are stored in the database for now; a file store would suit 2,500
  people better.
- Nobody has checked the screens by eye yet: this build environment has no browser,
  so there are no screenshots.
- OTP needs an SMS provider. Email sending isn't wired.
- An HR Admin limited to some branches still sees every branch on Roles & access and
  Hierarchy.
- A few spec points need a decision: whether HR Admin may run payroll, how much the
  MD may change, whether the auditor sees the directory, and whether HR may grant the
  Auditor role.
