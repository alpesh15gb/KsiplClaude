# Payroll API (v1)

All endpoints need `Authorization: Bearer <token>` from `POST /api/v1/auth/login`. Responses use the usual envelope: `{ "data": … }`, errors `{ "error": { code, message, fields? } }` (401, 403, 404, 409, 422). Types are in `src/shared/payroll.ts`. Amounts are rupees (numbers, up to 2 decimals); months are `YYYY-MM`, dates `YYYY-MM-DD`.

Employees see only their own payslips, and only once payroll publishes them. A parallel (trial) run's payslips are never shown. Payroll staff can open anyone's payslip by id.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/v1/payroll/payslips` | My published payslips, newest first (`ApiPayslipListItem[]`). `isNew` until I open it |
| GET | `/api/v1/payroll/payslips/{id}` | One payslip in full (`ApiPayslip`): earnings, deductions, employer contributions, tax so far, year to date. Marks it seen |
| GET | `/api/v1/payroll/payslips/{id}/pdf` | The same payslip as a PDF (`application/pdf`, inline) |
| GET | `/api/v1/payroll/tax` | My tax declaration for the year, the regime, and the projected tax month by month (`ApiTax`) |
| PUT | `/api/v1/payroll/tax` | Save my declaration: `{ regime: "NEW"\|"OLD", metro, items: [{ code, declared }], submit }`. `submit: false` keeps a draft. Codes are `TAX_DECLARATION_CODES` |
| GET | `/api/v1/payroll/summary` | For a home card: latest payslip, unread count, tax for the year (`ApiPayrollSummary`) |

## Errors to expect

| Status | `code` | When |
|---|---|---|
| 403 | `forbidden` | The login has no payroll access, or salary figures are switched off for it |
| 404 | `not_found` | No such payslip, someone else's payslip, or one that isn't published yet |
| 422 | `validation_failed` | A declaration field is wrong (see `fields`) |

## For other modules

- Payroll reads unpaid leave through `getPayrollLeaveInputs` (leave) and the locked month through `attendanceSummaryFor` (attendance). Overtime hours from attendance are used only when Payroll settings turn on `otherSettings.overtimeFromAttendance`.
- Salary revisions above 15% and every payroll run go to the MD through the shared approvals inbox (`module: "payroll"`, request types `SALARY_REVISION` and `PAYROLL_RUN`).
