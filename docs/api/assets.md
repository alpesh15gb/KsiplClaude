# HRMS API v1: Assets

Endpoints the mobile app uses for company assets: what I hold, asking for an asset, and (for HR) the register
with issue and take back. General rules (base URL, tokens, the `{ data }` / `{ error }` envelope, paging) are in
[../api-v1.md](../api-v1.md). Request and response types are in `src/shared/assets.ts` (zod schemas, shared
with the app). All examples use made-up people and numbers.

## Conventions

- **Auth.** Every call needs `Authorization: Bearer <token>` from `POST /api/v1/auth/login` or the OTP sign-in.
- **Dates** (`purchaseDate`, `warrantyEnd`, `expectedReturn`, `neededBy`) are `YYYY-MM-DD` in India time.
  Instants (`issuedAt`, `returnedAt`, `createdAt`) are ISO 8601 UTC; show them in IST.
- **Money** is in paise (`purchaseCostPaise`, `valuePaise`). Cost is only sent to HR Admin and MD; for
  anyone else it is `null`.
- **Statuses.** Asset: `IN_STOCK`, `ISSUED`, `IN_REPAIR`, `LOST`, `RETIRED`. Condition: `NEW`, `GOOD`, `FAIR`,
  `DAMAGED`, `NOT_WORKING`. Request: `PENDING` → `APPROVED` → `FULFILLED`, or `REJECTED` / `WITHDRAWN`.
  Labels for all of these are exported from `src/shared/assets.ts` (`ASSET_STATUS_LABEL` etc.).
- An asset has at most one holder. Issuing needs it to be `IN_STOCK`; take it back first to give it to someone
  else. Every issue and take back is kept as an assignment row, so the history never loses anyone.

## Permissions

| Endpoint | Who |
|---|---|
| `GET /assets/mine`, `GET /assets/requests`, `POST /assets/requests`, `POST /assets/requests/{id}/withdraw` | `assets.self` (every employee) |
| `GET /assets/categories` | anyone with an assets permission |
| `GET /assets` | `assets.manage` (HR Admin) or `assets.view` (MD, read-only) |
| `GET /assets/{id}` | HR Admin and MD: any asset. The holder and their supervisors (`assets.team`): while they or their team hold it, without cost |
| `POST /assets/{id}/issue`, `POST /assets/{id}/return` | `assets.manage` (HR Admin) |

Auditors have no access to assets. An account without an employee record gets `404 no_employee` from
`/assets/mine`.

## Errors

| Status | Code | When |
|---|---|---|
| 401 | `unauthenticated` | No token, expired or signed out |
| 403 | `forbidden` | The role can't do this, or the asset isn't held by me or my team |
| 404 | `not_found` / `no_employee` | Unknown id; account without an employee record |
| 409 | `conflict` | Asset not in stock (already issued, in repair, lost, retired), nothing to take back, a request for that category is already open, request already closed |
| 422 | `validation_failed` | Field checks failed (see `fields`) |

Show `error.message` to the person; it is written for them (e.g. "This asset is already issued to Ravi
Kumar. Take it back first.").

## My assets

### `GET /api/v1/assets/mine`

What I hold now (oldest issue first) and my 20 most recent requests.

```json
{ "data": {
  "assets": [{
    "assignmentId": "cm…", "assetId": "cm…", "tag": "LAP-0001", "name": "Dell Latitude 5440",
    "category": { "id": "cm…", "name": "Laptop / desktop", "icon": "laptop" },
    "serialNumber": "DL5440-7H2K9P3", "makeModel": "Dell Latitude 5440",
    "issuedAt": "2025-04-11T05:30:00.000Z", "conditionAtIssue": "NEW", "expectedReturn": null, "issueNote": null
  }],
  "requests": [ /* AssetRequestView, see below */ ]
} }
```

`category.icon` is one of `laptop`, `smartphone`, `sim`, `car`, `wrench`, `hard-hat`, `ruler`, `monitor`,
`printer`, `armchair`, `box`.

### `GET /api/v1/assets/categories?requestable=true`

Active categories. With `requestable=true`, only those an employee may ask for (vehicles, for example, are
not). Use it to fill the request form.

```json
{ "data": [{ "id": "cm…", "code": "PHN", "name": "Mobile phone", "icon": "smartphone",
             "description": "Company phone with charger.", "requestable": true, "isActive": true }] }
```

## Requests

### `GET /api/v1/assets/requests`

My requests, newest first (up to 50). Each item:

```json
{
  "id": "cm…",
  "employee": { "id": "cm…", "name": "Asha Rao", "code": "E0007", "designation": "Site Engineer" },
  "category": { "id": "cm…", "name": "Mobile phone", "icon": "smartphone" },
  "reasonKind": "PROJECT_NEED", "reason": "Site visits for measurement; need a phone for photos.",
  "neededBy": "2026-12-21", "status": "PENDING", "createdAt": "2026-12-11T04:30:00.000Z",
  "decidedAt": null, "decisionComment": null,
  "waitingOn": "Step 1 of 2: Vikram Shah",
  "steps": [
    { "order": 1, "name": "Vikram Shah", "status": "WAITING", "decidedAt": null, "comment": null },
    { "order": 2, "name": "HR Admin", "status": "WAITING", "decidedAt": null, "comment": null }
  ],
  "fulfilledAsset": null, "fulfilledAt": null
}
```

### `POST /api/v1/assets/requests` → `201`

```json
{ "categoryId": "cm…", "reasonKind": "PROJECT_NEED", "reason": "Site visits for measurement", "neededBy": "2026-12-21" }
```

`reasonKind` is `NEW_JOINER`, `REPLACEMENT`, `PROJECT_NEED` or `OTHER` (default). `reason` 3–500 characters;
`neededBy` optional, not in the past. The request goes through core approvals (`module: "assets"`,
`requestType: "ASSET_REQUEST"`): my reporting manager first, then any one HR Admin. Approvers decide it with
`POST /api/v1/approvals/{id}/decision` like any other approval. Once approved, HR issues an asset from stock
and the request becomes `FULFILLED`. With no manager and no HR Admin to ask, it is approved straight away.

Response: `{ "data": { "id": "cm…", "status": "PENDING", "approvalRequestId": "cm…", "message": "Sent to Vikram for approval." } }`

`409` when I already have an open (pending or approved) request for that category.

### `POST /api/v1/assets/requests/{id}/withdraw`

Withdraw my own `PENDING` or `APPROVED` request. No body. `409` if it is already closed; `403` for someone
else's.

## Register (HR Admin, MD)

### `GET /api/v1/assets?q=&status=&categoryId=&branchId=&page=`

25 per page, newest tag first. `q` matches tag, name, serial number, make, model and the holder's name or
employee code. Retired assets are hidden unless `status=RETIRED`.

```json
{ "data": [{
    "id": "cm…", "tag": "LAP-0007", "name": "HP ProBook 450 G10",
    "category": { "id": "cm…", "code": "LAP", "name": "Laptop / desktop", "icon": "laptop" },
    "serialNumber": "5CD4110ABC", "make": "HP", "model": "ProBook 450 G10",
    "status": "IN_STOCK", "condition": "NEW",
    "branch": { "id": "cm…", "name": "Head Office" }, "locationNote": "IT cupboard",
    "holder": null, "issuedAt": null,
    "purchaseDate": "2026-10-03", "purchaseCostPaise": 6850000, "warrantyEnd": "2029-10-02"
  }],
  "meta": { "page": 1, "pageSize": 25, "pages": 1, "total": 6 } }
```

### `GET /api/v1/assets/{id}`

The asset (same fields as a list item, plus `notes`, `retiredAt`, `retiredReason`), its `assignments`
(newest first: who had it, when, condition out and back, notes) and `events` (the full timeline: added,
edited, issued, returned, repair, lost, found, retired). `meta.canManage` says whether to show HR actions.

### `POST /api/v1/assets/{id}/issue` → `201` (HR Admin)

```json
{ "employeeId": "cm…", "condition": "GOOD", "note": "With charger and bag", "expectedReturn": null, "requestId": "cm…" }
```

Only `employeeId` is required; `condition` defaults to the asset's current condition. `requestId` fulfils an
approved request; it must be for the same person and category. The employee can't have left.

Response: `{ "data": { "assignmentId": "cm…", "message": "LAP-0007 issued to Asha Rao." } }`

### `POST /api/v1/assets/{id}/return` (HR Admin)

```json
{ "condition": "GOOD", "note": "Returned at exit", "branchId": null }
```

Closes the open assignment. The asset goes back to `IN_STOCK`, or to `IN_REPAIR` when the condition is
`NOT_WORKING`. `branchId` moves it to another branch's store.

Response: `{ "data": { "assignmentId": "cm…", "status": "IN_STOCK", "message": "LAP-0007 taken back from Asha Rao." } }`

Adding and editing assets, repair / lost / found / retire, and categories are web-only (Assets screens).
