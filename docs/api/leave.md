# Leave API (v1)

All endpoints need `Authorization: Bearer <token>` from `POST /api/v1/auth/login`. Responses use the usual envelope: `{ "data": … , "meta"?: … }`, errors `{ "error": { code, message, fields? } }` (401, 403, 404, 409, 422). Types are in `src/shared/leave.ts`.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/v1/leave/balances?employeeId=&year=` | Balance cards (self, or a team member for managers and HR) |
| GET | `/api/v1/leave/types` | Leave types I can apply for, with rules the form needs |
| POST | `/api/v1/leave/preview` | Days counted, balance after, warnings, approver route. Saves nothing |
| GET | `/api/v1/leave/requests?scope=mine\|team\|all&status=&from=&to=&cursor=` | Requests, newest first; `meta.nextCursor` |
| POST | `/api/v1/leave/requests` | Apply. 201 with `{ id, status, days, message }` |
| GET | `/api/v1/leave/requests/{id}` | Request, days, approval steps, `canWithdraw`, `canCancel`, `canDecide` |
| POST | `/api/v1/leave/requests/{id}/withdraw` | Withdraw while still pending |
| POST | `/api/v1/leave/requests/{id}/cancel` | `{ dates? }`. Future days cancel at once; past days go to the approver (`needsApproval: true`) |
| GET | `/api/v1/leave/approvals` | Leave and comp-off requests waiting for my decision |
| POST | `/api/v1/leave/approvals/{id}/decide` | `{ decision: "approve"\|"reject", comment? }`; `id` is the leave request or comp-off id. HR can decide any pending leave |
| GET | `/api/v1/leave/calendar?month=YYYY-MM&scope=team\|all` | Team month grid |
| GET | `/api/v1/leave/calendar?date=YYYY-MM-DD` | Who is off that day |
| GET | `/api/v1/leave/holidays?year=` | My branch's holidays and optional holiday picks |
| POST / DELETE | `/api/v1/leave/holidays/{id}/pick` | Pick or remove an optional holiday |
| GET / POST | `/api/v1/leave/comp-off` | My comp-off credits; claim `{ workedDate, portion, note? }` |
| GET | `/api/v1/leave/ledger?employeeId=&year=&leaveTypeId=` | Every credit and debit behind a balance |

## For payroll

`getPayrollLeaveInputs(tenantId, { from, to, employeeIds? })` in `src/lib/services/leave/payroll.ts` returns per employee: `lopDays`, `paidLeaveDays`, `byType` and posted `encashments`. `getLeaveEncashOnExit(tenantId, employeeId, exitDate)` gives the days to pay out in full and final settlement.

## For attendance

`leaveDaysFor` and `holidaysFor` in `src/lib/services/leave/feed.ts`. Approving or cancelling leave and changing a published holiday queue an attendance recompute for the affected days.
