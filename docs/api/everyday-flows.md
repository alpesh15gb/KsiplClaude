# Approvals that get stuck, and contract labour on site

Endpoints for the phone app. All need `Authorization: Bearer <token>` and answer in the usual `{ "data": … }` / `{ "error": … }` shape.

## Approvals

The approvals inbox (`GET /api/v1/approvals`) now marks each card with two flags:

- `canStepIn`: you (HR Admin or MD) can decide this one in place of the approver it's waiting on.
- `canPassOn`: the approver can hand it to someone else.

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/v1/approvals/{id}/step-in` | `{ "decision": "approve" \| "reject", "reason": "…" }` | HR Admin or MD decides in place of the waiting approver. The reason (3+ characters) is shown on the request. HR can't step in on payroll or salary approvals. |
| POST | `/api/v1/approvals/{id}/pass` | `{ "toEmployeeId": "…", "reason": "…", "stepId"?: "…" }` | Hands the waiting step to someone else: your own step, or (HR Admin / MD) anyone's. The new approver is alerted. |

The server alerts the approver when a request reaches them, reminds them once after the reminder hours, and passes it to their own manager after the escalation hours (or at once when they're on approved leave that day). HR sets both under Approvals > Rules. The requester is told when it's decided.

## Contract labour: today on site

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/contractors/day?date=YYYY-MM-DD` | Workers on the sites the caller can see, with today's mark. `date` defaults to today; no future dates. |
| POST | `/api/v1/contractors/day` | `{ "date": "YYYY-MM-DD", "marks": [{ "workerId": "…", "mark": "P" \| "H" \| "A" \| "W" \| "" }] }` |

Marks: `P` present, `H` half day, `A` absent, `W` weekly off, `""` clears the day. A site supervisor (the manager of the site's project) can mark only their own sites, up to 35 days back. Days on a verified wage sheet can't change.

`fromMachine: true` on a worker means the mark came from the site's attendance machine, through the worker's machine number. A hand mark always wins over the machine.

```
$ curl -s -X POST http://localhost:3000/api/v1/contractors/day -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
    -d '{"date":"2026-12-24","marks":[{"workerId":"cmx…","mark":"P"},{"workerId":"cmy…","mark":"H"}]}'
{"data":{"saved":2,"skipped":0}}
```
