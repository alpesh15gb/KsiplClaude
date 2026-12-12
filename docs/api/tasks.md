# Tasks and timesheets API (v1)

Endpoints for the mobile app's **My tasks**, **Assign**, **Work report** and **Timesheets** screens. Read `docs/api-v1.md` first: base URL, Bearer tokens, the `{data, meta}` / `{error}` envelope and error codes are the same here.

- **Root:** every path below is under `/api/v1` (so `/tasks/mine` means `GET <base>/api/v1/tasks/mine`).
- **Types:** request and response schemas are in `src/shared/tasks.ts` (zod, exported from `src/shared/index.ts`). Status, priority, reason chips and timesheet status are string unions there.
- **Who sees what:** an employee sees their own tasks; a supervisor sees the tasks of people reporting to them; a manager of managers can pass `scope=all` on the board to see their whole tree; MD, HR Admin and Auditor (report view, read-only for Auditor) see everyone. A task you may not see answers **404**, not 403.
- **Times:** due dates are stored as UTC timestamps and shown in IST. Due input accepts chips (`TODAY`, `TOMORROW`, `THIS_WEEK`) or `{date: "YYYY-MM-DD", time?: "HH:mm"}`; the time defaults to the assignee's shift end.
- **Offline:** status changes, ticks, comments and proof photos accept `clientAt` (the phone's time of the action). The server keeps it and shows "Synced 2h later" when the gap is over 15 minutes.
- **Hours:** timesheet entries take `minutes` (number) or `hours` (string: `"1.5"`, `"1:30"` or `"90m"`). Minimum 15 minutes, at most 24 hours a day, no future dates.
- **Quiet hours:** notices created between 21:00 and 08:00 IST are held and appear at 08:00, unless marked urgent.
- **Permissions used:** `tasks.self`, `tasks.assign`, `tasks.viewAll`, `tasks.report.view`, `tasks.settings.manage`, `timesheet.self`, `timesheet.team`.

## Status flow

`TODO` → `IN_PROGRESS` → `DONE` → `VERIFIED` (only when the task needs checking). `BLOCKED` needs a reason chip. `CANCELLED` can be restored within 7 days. Done can be undone within 15 minutes; a verifier or manager can reopen Done, or Verified within 7 days. Proposed tasks (`origin: PROPOSED`) wait for the manager's approve or reject.

Timesheet weeks: `DRAFT` → `SUBMITTED` → `APPROVED` (locked) or `RETURNED` (with a comment); the employee can withdraw a submitted week; HR Admin can unlock an approved one. Approvals also appear in the core Approvals inbox (`module: "tasks"`, `requestType: "TIMESHEET"`).

## Example: assign, finish, check

```http
POST /api/v1/tasks
Authorization: Bearer <supervisor token>
{"title": "Check slab BOQ quantities", "assigneeIds": ["<employeeId>"], "due": {"chip": "TOMORROW"},
 "priority": "HIGH", "checklist": ["Level 3", "Level 4"]}
→ 200 {"data": {"created": false, "needsConfirmation": true, "warnings": [{"kind": "week_off", "date": "2026-12-12", ...}]}}
   (send again with "force": true → 201 {"data": {"created": true, "taskIds": [...], "undoUntil": "..."}})

POST /api/v1/tasks/<id>/status   {"to": "IN_PROGRESS"}                (assignee)
POST /api/v1/tasks/<id>/status   {"to": "DONE", "logMinutes": 90}       (assignee; also logs 1h 30m on the timesheet)
POST /api/v1/tasks/<id>/verify   {}                                      (supervisor)
```

## Tasks: my work

### `GET /tasks/mine`

My tasks in four sections (New · Today · Upcoming · Done).

### `POST /tasks`

Assign (one task per person), add a personal task (personal: true) or propose one to my manager (propose: true). 201 when created. 200 with created: false + warnings when someone is on leave / holiday / week off on the due date: send again with force: true.

### `GET /tasks/:id`

Everything on the task screen (checklist, updates, files, history, batch copies) plus what I may do with it. Opening it as the assignee marks it seen. 404 when it doesn't exist or I may not see it.

### `PATCH /tasks/:id`

Edit (assigner or manager; the assignee for personal / proposed tasks). Send only what changed; applyToBatch edits every open copy.

### `POST /tasks/:id/status`

{to, blockedReason?, note?, clientAt?, logMinutes?} Start, block (reason required; note for OTHER), done (checklist / proof rules apply: 422), undo Done within 15 minutes (to: TODO). 403 when not allowed.

### `POST /tasks/:id/checklist`

{text}: add an item (max 30). 201.

### `POST /tasks/:id/checklist/:itemId`

{done?}: tick / untick (toggles when `done` is left out). The first tick by the assignee starts a To do task.

### `POST /tasks/:id/comments`

{body, mentions?, attachmentIds?, clientAt?} An update on the task. Upload files first (POST …/attachments) and pass their ids to show them under this update. 201.

### `POST /tasks/:id/attachments`

Upload a photo or file (max 10 MB, 10 per task). multipart/form-data: file + purpose (REFERENCE|PROOF) + capturedAt + lat + lng + fromCamera. Fallback: JSON {fileName, mimeType, dataBase64, ...}. Proof photos must come from the camera when the company setting says so. 201.

### `GET /tasks/:id/attachments/:attachmentId`

The file's bytes (Bearer token required, same visibility as the task). Images and PDFs are inline.

### `POST /tasks/undo`

{taskIds}: within 5 minutes of assigning, deletes the tasks (still To do) without notifying anyone. 409 when it's too late.

### `POST /tasks/carry-forward`

{taskIds}: moves open tasks to each assignee's next working day at the same time (original due is kept for KPIs).

### `POST /tasks/extend-due`

{taskIds, date, time?}: new due date (IST); time defaults to the task's current due time.


## Tasks: supervisor actions

### `POST /tasks/:id/verify`

The verifier marks a Done task as checked. 409 when the task isn't in Done.

### `POST /tasks/verify`

{taskIds}: bulk "checked". Tasks not in Done are skipped.

### `POST /tasks/:id/reassign`

{toEmployeeId, reason?}: moves an open task to someone else in my scope; status goes back to To do. Both people are told.

### `POST /tasks/:id/reopen`

{reason, note?, due?}: verifier or manager sends a Done / Verified task back to To do (Verified only within 7 days).

### `POST /tasks/:id/cancel`

{reason, note?}: assigner or manager in scope (or the owner of a personal task). Can be restored within 7 days.

### `POST /tasks/:id/restore`

Undo a cancel (within 7 days) back to the previous status.

### `GET /tasks/proposals`

Tasks my team proposed, waiting for my decision (oldest first).

### `POST /tasks/proposals`

{taskId, decision: approve|reject, reason?, dueAt?, priority?} Approve turns it into an assigned task (optionally with a new due / priority); reject needs a reason. 409 when it was already decided.

### `GET /tasks/options?q=`

What the assign sheet needs. People I may assign to (recent first), projects, categories, templates, settings flags and the reason chips.


## Reports

### `GET /tasks/board?period=today&scope=direct|all&manager=&from=&to=`

&projectId=&categoryId=&priority=&person=&assignedByMe=true&status=&page=&pageSize= The live done/pending board for my team (or a manager's board, read-only, for MD / HR / a manager above). Same numbers as the 7 pm summary. tasks are paged (meta: page, pageSize, total, hasMore); people and totals are always complete.

### `GET /tasks/summary?date=YYYY-MM-DD&manager=`

The end-of-day summary for my direct team (or a manager's, read-only): headline, pending grouped by person (today / older), done list, per-person table, one line per sub-manager's team, and the stored 7 pm snapshot.

### `GET /tasks/rollup?period=&from=&to=&view=manager|department&all=true&under=`

One row per manager (directly under me, every manager with all=true, or under someone with under=). Managers see only managers in their own tree; the company line and the department view are for MD / HR Admin / Auditor.

### `GET /tasks/digest?kind=daily|weekly`

The MD digest (yesterday / last week): company line, per-supervisor and per-department tables, attention list.


## Notifications

### `GET /tasks/notifications?limit=30`

The task & timesheet bell, newest first. Items held for quiet hours (21:00–08:00 IST) appear at 08:00. meta: { unread, limit }.

### `POST /tasks/notifications/read`

{ids?}: mark these (or, without ids, all) as read.


## Timesheets

### `GET /tasks/timesheets/week?date=YYYY-MM-DD&employee=`

My week (or a team member's, read-only for the manager / HR): days with logged vs device hours and gap flags, entries, suggestions, projects, activities.

### `POST /tasks/timesheets/entries`

{workDate, minutes | hours, taskId?, projectId?, activityTypeId?, note?, billable?, employeeId?}: log time (min 15 minutes, max 24 h a day, no future dates). employeeId = a manager logging for a team member. 201.

### `PATCH /tasks/timesheets/entries/:id`

Change an entry (send only what changed). The date can move only within the same week. 409 when the week is submitted or approved.

### `DELETE /tasks/timesheets/entries/:id`



### `POST /tasks/timesheets/copy-last`

{date?}: copies last week's rows (with hours) onto the same weekdays of the week containing `date` (default today). Days that would break a rule (future, leave, 24 h cap) are skipped.

### `POST /tasks/timesheets/submit`

{date?, note?}: submit the week containing `date` (default today) to my reporting manager. With nobody to approve, it is approved at once. 409 when already submitted; note is required on red-flag days when the company asks for it.

### `POST /tasks/timesheets/:id/withdraw`

Take back a submitted week to edit it.

### `GET /tasks/timesheets/team?date=&scope=direct|all`

Who submitted, who is missing, returned and approved for the week, with logged vs device hours.

### `POST /tasks/timesheets/:id/decision`

{decision: approve|return, comment?, entryComments?} The person's manager approves (locks the week) or returns it with a comment (required). Same effect as deciding it in the Approvals inbox. 409 when it isn't waiting any more.

### `POST /tasks/timesheets/:id/unlock`

{reason}: HR Admin reopens an approved week (it goes back to the employee as Returned).


## Scheduled jobs (server only)

### `POST /tasks/jobs`

{job: recurring|eod|md-daily|md-weekly|overdue|all, tenantId?, at?, force?} Scheduled jobs, called by a cron, NOT the mobile app: needs the header x-cron-secret = TASKS_CRON_SECRET (503 when the server has none set). "all" runs whatever is due now in IST; every job is safe to repeat.
