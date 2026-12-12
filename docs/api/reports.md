# HRMS API v1: Reports

The same company-wide reports as the web Reports page (headcount, attendance, leave, payroll, tasks), with the
same filters, access checks and salary rules. General rules (base URL, tokens, the `{ data }` / `{ error }`
envelope) are in [../api-v1.md](../api-v1.md). The view types are in `src/lib/services/reports/types.ts`.

## Endpoints

| Endpoint | What it returns |
|---|---|
| `GET /api/v1/reports` | `scope` (`team` or `all`), the reports this person can open, and `locked` reports with the reason |
| `GET /api/v1/reports/{key}` | One report: `tiles`, `tables` (columns, rows, totals), `notes`, the filters used, and the filter choices (`options`) for pickers |
| `GET /api/v1/reports/{key}/export?format=xlsx\|csv&table=` | The file. Excel holds every table; CSV holds `table`, or the report's main table |

`key` is one of `headcount`, `attendance`, `leave`, `payroll`, `tasks`.

## Filters (query string, all optional)

`from`, `to` (`YYYY-MM-DD`) for date-range reports, `month` (`YYYY-MM`) for monthly ones, and `entity`, `branch`,
`dept`, `type` (employment type), `status` (each report's own statuses, listed in `statuses` on the hub).
Unknown or out-of-scope values are ignored, never widened.

## Who sees what

| Who | Reports |
|---|---|
| Supervisors (`reports.team`) | Headcount, attendance, leave and tasks for their own team |
| MD, HR Admin, Payroll Admin, Auditor (`reports.all`) | The same, company-wide |
| Payroll report (`reports.payroll`) | Only with salary access. The auditor sees totals only, and `filtersLocked` is `true` |

Every download writes an audit entry. Errors: `401 unauthenticated`, `403 forbidden` (with the reason, such as
no salary access), `404 not_found` (unknown report), `400 validation_failed`.
