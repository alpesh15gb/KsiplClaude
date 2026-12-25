# HRMS API v1 (for the mobile app)

JSON API under `/api/v1` for the React Native (Expo) app. Same data, roles and field-masking rules as the web app.

- **Contract:** `src/shared/` holds the zod schemas, TypeScript types, role/permission unions and a typed fetch client. It imports nothing but `zod`, so the app can copy the folder or import it directly.
- **Code:** routes in `src/app/api/v1/**`, helpers and read queries in `src/lib/api/**`.

## Contents

1. [Base URL and versioning](#1-base-url-and-versioning)
2. [Sign-in and tokens](#2-sign-in-and-tokens)
3. [Response and error format](#3-response-and-error-format)
4. [Access rules](#4-access-rules)
5. [Endpoints](#5-endpoints)
6. [Using the shared client](#6-using-the-shared-client)
7. [Demo logins](#7-demo-logins)
8. [Coming next](#8-coming-next)

---

## 1. Base URL and versioning

| Environment | Base URL |
|---|---|
| Local dev | `http://localhost:3000` (from a phone or emulator use the machine's LAN IP, e.g. `http://192.168.1.20:3000`; Android emulator: `http://10.0.2.2:3000`) |
| Production | `https://<your-hrms-host>` |

- API root: `<base>/api/v1`. Health check (no auth): `GET <base>/api/health`.
- Breaking changes go to `/api/v2`. Within v1, fields are only added, never renamed or removed. Clients must ignore fields they don't know.
- Every response has `Cache-Control: no-store`. There is no CORS on purpose: native apps don't need it.
- Dates: timestamps are ISO 8601 UTC (`2026-12-10T08:30:00.000Z`); calendar dates are `YYYY-MM-DD`. Show times in the tenant's time zone (`tenant.timezone`, `Asia/Kolkata`), dates as "10 Dec 2026".

## 2. Sign-in and tokens

- Sign in with **password** (`POST /auth/login`) or **mobile OTP** (`POST /auth/otp/request`, then `POST /auth/otp/verify`). Both return the same payload with an opaque `token`.
- Send it on every call: `Authorization: Bearer <token>`. Store it in the device's secure storage (Expo SecureStore), never in AsyncStorage.
- **Only the Bearer header is accepted** on `/api/v1`. The web cookie (`hrms_session`) is ignored here.
- **Lifetime:** 30 days, sliding. Using the token moves the expiry forward (checked at most once an hour). `expiresAt` in the sign-in response is the expiry at sign-in time.
- **Device name:** send `deviceName` in the sign-in body, or an `X-Device-Name` header (e.g. "Arjun's Pixel 8"). It shows in the signed-in devices list.
- **Sign out:** `POST /auth/logout` revokes the token at once. `DELETE /auth/sessions/:id` signs out another device.
- Any `401` means the token is missing, expired or revoked: clear it and show the sign-in screen.
- If `user.mustChangePassword` is true, ask the person to change their password on the web for now (the change-password endpoint is coming later).
- **Limits:** sign-in attempts are rate-limited per IP (20 a minute for login, 10 a minute for OTP requests) and per IP + identifier. Five wrong passwords lock the account for 15 minutes. At most 3 OTPs per number in 10 minutes. Over a limit you get `429` with a `Retry-After` header (seconds).
- **OTP in development:** SMS isn't wired yet. When the server runs with `OTP_DEV_ECHO=true` and isn't in production, `/auth/otp/request` returns the code as `devCode` (only for numbers that have an active account). Production never returns it.

## 3. Response and error format

Success:

```json
{ "data": { ... }, "meta": { ... } }
```

`meta` is only present on lists (`nextCursor`, `limit`, `total`).

Error:

```json
{ "error": { "code": "validation_failed", "message": "Some details need fixing. Check the highlighted fields.", "fields": { "emergencyContacts.0.mobile": "Mobile must be 10 digits starting 6-9." } } }
```

`message` is plain, friendly text you can show as is. `fields` (field path to message) only comes with validation errors. Stack traces never leave the server.

| HTTP | `code` | When |
|---|---|---|
| 400 | `bad_request` | Body isn't valid JSON, or too large |
| 401 | `unauthenticated` | No token, or token expired / revoked |
| 401 | `invalid_credentials` | Wrong email/mobile + password (one message for both, so accounts can't be discovered), wrong or expired OTP |
| 403 | `forbidden` | Signed in, but the role can't do this |
| 403 | `account_disabled` | Account switched off by HR |
| 404 | `not_found` | Record (or endpoint) doesn't exist in this company, or you may not see it |
| 404 | `no_employee` | `/me/profile` for an account without an employee record (e.g. the external auditor) |
| 409 | `conflict` | Clashes with an existing record |
| 422 | `validation_failed` | Body or query failed checks; see `fields` |
| 429 | `rate_limited` | Too many attempts; wait `Retry-After` seconds |
| 500 | `internal` | Our bug; retry later |

## 4. Access rules

Everything is scoped to the signed-in person's company (tenant). The rules are the web's (`src/lib/rbac.ts`):

- **Roles:** stored `MD`, `HR_ADMIN`, `PAYROLL_ADMIN`, `AUDITOR`; derived `MANAGER` (has at least one active direct report; shown as "Supervisor") and `EMPLOYEE` (has an employee record). Permissions are the union of all roles. `primaryRole` is the highest role and decides the mobile tabs.
- **Profile groups** (`access` on a profile):
  - `full`: self, and anyone with `employee.view.all` (MD, HR Admin, Payroll Admin). Every group is sent; sensitive fields still follow the table below.
  - `work`: a supervisor looking at their team (or dotted-line reports): work details, plus personal mobile and emergency contacts for their own team.
  - `directory`: everyone else (and the Auditor): name, photo, designation, department, branch, work email, managers.
- **Sensitive fields** come as `{ visibility, value, canReveal }`, or `null` when the viewer may not see them:

| Field | Self | Supervisor (team) | HR Admin | Payroll Admin | MD |
|---|---|---|---|---|---|
| PAN | full | – | full | full | masked `XXXXXX234E` |
| Aadhaar (only last 4 stored) | `XXXX XXXX 1234` | – | `XXXX XXXX 1234` | `XXXX XXXX 1234` | `XXXX XXXX 1234` |
| UAN, ESIC IP, previous PF ID | full | – | full | full | full |
| Bank account | `XXXXXXXX4908` | – | masked (none if the "can see salary" switch is off) | full | masked |
| DOB, address, family | full | – | full | full | full |
| Personal mobile/email, emergency contacts | full | full | full | full | full |

  `canReveal: true` means the person may reveal the full value (audited). The reveal endpoint is coming later; for now show the masked value. Viewing someone else's full PAN or bank number is written to the audit log.
- Draft and exited people are hidden from the directory, team and org chart; only people with `employee.view.all` can list or open them.

## 5. Endpoints

All examples are trimmed transcripts from the seeded demo data (Shree Infra Consultants). `$T` is a token from sign-in. IDs are database IDs and change when the demo data is re-seeded.

| Method | Path | Auth / permission |
|---|---|---|
| GET | `/api/health` | none |
| POST | `/api/v1/auth/login` | none |
| POST | `/api/v1/auth/otp/request` | none |
| POST | `/api/v1/auth/otp/verify` | none |
| POST | `/api/v1/auth/logout` | token |
| GET | `/api/v1/auth/sessions` | token |
| DELETE | `/api/v1/auth/sessions/:id` | token (own devices only) |
| GET | `/api/v1/me` | token |
| GET, PATCH | `/api/v1/me/profile` | token + employee record |
| GET | `/api/v1/employees` | `directory.view` |
| GET | `/api/v1/employees/:id` | `directory.view` (groups per access rules) |
| GET | `/api/v1/team` | `employee.view.team` or `tasks.viewAll` |
| GET | `/api/v1/org-chart?view=reporting\|department` | `orgchart.view` |
| GET | `/api/v1/masters` | `org.view` |
| GET | `/api/v1/modules` | token |

### GET /api/health

```
$ curl -s http://localhost:3000/api/health
{"ok":true,"version":"1.0.0","api":"v1","time":"2026-12-10T21:27:35.865Z"}
```

Not wrapped in `{ data }`, so load balancers can check it simply.

### POST /api/v1/auth/login

Body: `{ "identifier": "email or 10-digit mobile", "password": "...", "deviceName"?: "..." }`. The mobile can be written as `+91 93499 22879`, `09349922879` or `9349922879`.

```
$ curl -s -X POST http://localhost:3000/api/v1/auth/login \
    -H 'Content-Type: application/json' -H 'X-Device-Name: Arjun Pixel 8' \
    -d '{"identifier":"arjun.deshmukh@shreeinfra.in","password":"Demo@1234"}'
{
  "data": {
    "token": "Q2WQlzAaLSo6bOuETK3VlX1kYKmGT7yMkrrZHP02VMA",
    "expiresAt": "2027-01-09T21:27:42.616Z",
    "user": { "id": "cmxi21jnw00c17dnlfzcgut01", "name": "Arjun Deshmukh", "email": "arjun.deshmukh@shreeinfra.in", "phone": "9349922879", "mustChangePassword": false },
    "roles": ["EMPLOYEE"],
    "primaryRole": "EMPLOYEE",
    "permissions": ["approvals.inbox", "assets.self", "attendance.self", "directory.view", "leave.self", "org.view", "orgchart.view", "payroll.self", "tasks.self", "timesheet.self"],
    "employee": {
      "id": "cmxi21jdk004d7dnlwvbdg2vb", "code": "SIC0007", "fullName": "Arjun Deshmukh", "preferredName": "Arjun", "displayName": "Arjun", "photoUrl": null,
      "designation": { "id": "cmxi21jcb002p7dnlk9bjely7", "name": "Quantity Surveyor" },
      "department": { "id": "cmxi21jbz00217dnl60sd3yj9", "name": "QS: Commercial" },
      "branch": { "id": "cmxi21jb8000i7dnl67icoe69", "name": "Pune Head Office", "code": "PUN-HO" },
      "workEmail": "arjun.deshmukh@shreeinfra.in", "status": "ACTIVE"
    }
  }
}
```

Wrong password, or an email that has no account, both give the same answer:

```
$ curl -s -i -X POST http://localhost:3000/api/v1/auth/login -H 'Content-Type: application/json' \
    -d '{"identifier":"arjun.deshmukh@shreeinfra.in","password":"wrong-one"}'
HTTP/1.1 401 Unauthorized
{"error":{"code":"invalid_credentials","message":"That email/mobile and password don't match. Check them and try again."}}
```

Other answers: `422` for a badly formed email/mobile (`fields.identifier`), `429` after too many attempts or when the account is locked, `403 account_disabled` when HR switched the account off.

### POST /api/v1/auth/otp/request

Body: `{ "phone": "9349922879" }`. Always answers `{ "sent": true }` for a valid number, whether or not it has an account.

```
$ curl -s -X POST http://localhost:3000/api/v1/auth/otp/request -H 'Content-Type: application/json' -d '{"phone":"9349922879"}'
{"data":{"sent":true,"devCode":"881192"}}          # devCode only in development with OTP_DEV_ECHO=true

$ curl -s -X POST http://localhost:3000/api/v1/auth/otp/request -H 'Content-Type: application/json' -d '{"phone":"12345678901"}'
{"error":{"code":"validation_failed","message":"Enter a valid 10-digit mobile number.","fields":{"phone":"Enter a valid 10-digit mobile number."}}}
```

The code is valid for 5 minutes, 5 tries. It goes out by SMS through the provider set in Settings > Messages & alerts. When no SMS provider is set up (and `OTP_DEV_ECHO` is off), the answer is `503`:

```
{"error":{"code":"not_configured","message":"Sign-in by SMS code isn't set up for your company yet. Use your password, or ask HR to reset it."}}
```

### POST /api/v1/auth/otp/verify

Body: `{ "phone": "9349922879", "code": "881192", "deviceName"?: "..." }`. Success returns exactly the login payload.

```
$ curl -s -X POST http://localhost:3000/api/v1/auth/otp/verify -H 'Content-Type: application/json' \
    -d '{"phone":"9349922879","code":"000000"}'
{"error":{"code":"invalid_credentials","message":"That code isn't right. Check the SMS and try again."}}

$ curl -s -X POST http://localhost:3000/api/v1/auth/otp/verify -H 'Content-Type: application/json' -H 'X-Device-Name: Arjun Pixel 8' \
    -d '{"phone":"9349922879","code":"881192"}'
{"data":{"token":"09Dqbz…","expiresAt":"2027-01-09T21:29:14.118Z","user":{…},"roles":["EMPLOYEE"],"primaryRole":"EMPLOYEE","permissions":[…],"employee":{…}}}

$ # the same code again
{"error":{"code":"invalid_credentials","message":"That code has expired. Request a new one."}}
```

### POST /api/v1/auth/logout

```
$ curl -s -X POST http://localhost:3000/api/v1/auth/logout -H "Authorization: Bearer $T"
{"data":{"signedOut":true}}

$ curl -s -i http://localhost:3000/api/v1/me -H "Authorization: Bearer $T"
HTTP/1.1 401 Unauthorized
{"error":{"code":"unauthenticated","message":"You're signed out. Sign in again and retry."}}
```

### GET /api/v1/auth/sessions and DELETE /api/v1/auth/sessions/:id

My signed-in devices (web and app), most recently used first. `current` marks the device making the call.

```
$ curl -s http://localhost:3000/api/v1/auth/sessions -H "Authorization: Bearer $T"
{"data":[
  {"id":"cmxi2kkll00147duvafdaat6p","channel":"API","deviceName":"Arjun Pixel 8","userAgent":"curl/8.5.0","ip":null,
   "createdAt":"2026-12-10T21:28:57.417Z","lastSeenAt":"2026-12-10T21:28:57.417Z","expiresAt":"2027-01-09T21:28:57.416Z","current":false},
  {"id":"cmxi2iyvt00057duvp1l6eejd","channel":"API","deviceName":"curl test (arjun)","userAgent":"curl/8.5.0","ip":null,
   "createdAt":"2026-12-10T21:27:42.617Z","lastSeenAt":"2026-12-10T21:27:42.617Z","expiresAt":"2027-01-09T21:27:42.616Z","current":true}
]}

$ curl -s -X DELETE http://localhost:3000/api/v1/auth/sessions/cmxi2kkll00147duvafdaat6p -H "Authorization: Bearer $T"
{"data":{"signedOut":true}}
```

That device's token stops working at once. Someone else's session ID gives `404` (it's never revealed whether it exists).

### POST /api/v1/me/push-token and DELETE /api/v1/me/push-token

Registers this phone for push alerts (approvals waiting, decisions, task alerts). Body: `{ "token": "ExponentPushToken[…]", "platform"?: "android" | "ios", "deviceName"?: "…" }`. Call it after sign-in and whenever Expo hands the app a new token. `DELETE` with `{ "token": "…" }` on sign-out.

```
$ curl -s -X POST http://localhost:3000/api/v1/me/push-token -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
    -d '{"token":"ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]","platform":"android"}'
{"data":{"registered":true}}
```

Push only goes out when HR has turned on "Phone app push" in Settings > Messages & alerts. A token that Expo reports as dead is removed on its own.

### GET /api/v1/me

Everything the app needs after sign-in: who I am, my roles and permissions, my manager, team size, company, legal entity, branch (with latitude/longitude and geofence radius for the coming punch-in), and a navigation hint.

```
$ curl -s http://localhost:3000/api/v1/me -H "Authorization: Bearer $T"     # as Arjun (Employee)
{
  "data": {
    "user": { "id": "cmxi21jnw00c17dnlfzcgut01", "name": "Arjun Deshmukh", "email": "arjun.deshmukh@shreeinfra.in", "phone": "9349922879", "mustChangePassword": false },
    "roles": ["EMPLOYEE"], "primaryRole": "EMPLOYEE",
    "permissions": ["approvals.inbox", "assets.self", "attendance.self", "directory.view", "leave.self", "org.view", "orgchart.view", "payroll.self", "tasks.self", "timesheet.self"],
    "employee": { "id": "cmxi21jdk004d7dnlwvbdg2vb", "code": "SIC0007", "fullName": "Arjun Deshmukh", "displayName": "Arjun", "…": "same as login" },
    "manager": { "id": "cmxi21jdf00477dnlrkpcl32t", "code": "SIC0006", "fullName": "Deepa Iyer", "displayName": "Deepa", "photoUrl": null, "designation": "Senior Quantity Surveyor" },
    "directReportsCount": 0,
    "teamCount": 0,
    "tenant": { "id": "cmxi21jau00007dnlr07cy310", "name": "Shree Infra Consultants", "timezone": "Asia/Kolkata", "managerScopeAllLevels": true },
    "legalEntity": { "id": "cmxi21jaw00027dnlpxc1gt8k", "name": "Shree Infra Consultants Private Limited", "tradeName": "Shree Infra", "logoUrl": null },
    "branch": { "id": "cmxi21jb8000i7dnl67icoe69", "code": "PUN-HO", "name": "Pune Head Office", "type": "OFFICE", "city": "Pune", "stateCode": "MH",
                "latitude": 18.5596, "longitude": 73.7799, "geofenceRadiusM": 150 },
    "nav": {
      "tabs": [
        { "kind": "link", "key": "home", "label": "Home", "icon": "home", "href": "/", "comingSoon": false },
        { "kind": "link", "key": "tasks", "label": "Tasks", "icon": "list-checks", "href": "/tasks", "comingSoon": true },
        { "kind": "plus", "key": "plus", "label": "New", "icon": "plus" },
        { "kind": "link", "key": "leave", "label": "Leave", "icon": "plane", "href": "/leave", "comingSoon": true },
        { "kind": "link", "key": "me", "label": "Me", "icon": "user", "href": "/me", "comingSoon": false }
      ],
      "quickActions": [
        { "key": "leave", "label": "Apply leave", "icon": "plane", "href": "/leave", "module": "leave", "comingSoon": true },
        { "key": "attendance", "label": "Regularise", "icon": "fingerprint", "href": "/attendance", "module": "attendance", "comingSoon": true },
        { "key": "timesheets", "label": "Log timesheet", "icon": "clock", "href": "/timesheets", "module": "timesheets", "comingSoon": true },
        { "key": "assets", "label": "Request asset", "icon": "laptop", "href": "/assets", "module": "assets", "comingSoon": true }
      ]
    }
  }
}
```

- `nav.tabs` are the bottom tabs for `primaryRole` (same as the web's mobile tabs, at most 5). `kind: "plus"` is the centre button that opens `quickActions`. `icon` is a lucide icon name; `href` is the web path and works as a stable screen key. Show a friendly "Coming soon" screen when `comingSoon` is true.
- Deepa (Supervisor) gets Home, Team, +, Approvals, Me and two more quick actions ("Assign task", "Mark team attendance"). The Auditor (no employee record) gets Home, Reports, Audit, Org chart, People, `employee: null`, `branch: null` and the company's default legal entity.

### GET /api/v1/me/profile

My own profile with `access: "full"`: same shape as `GET /employees/:id`.

```
$ curl -s http://localhost:3000/api/v1/me/profile -H "Authorization: Bearer $T"     # Arjun
{
  "data": {
    "id": "cmxi21jdk004d7dnlwvbdg2vb", "code": "SIC0007", "fullName": "Arjun Deshmukh", "preferredName": "Arjun", "displayName": "Arjun",
    "…summary fields…": "",
    "access": "full", "isSelf": true,
    "reportingManager": { "id": "cmxi21jdf00477dnlrkpcl32t", "fullName": "Deepa Iyer", "displayName": "Deepa", "…": "" },
    "dottedLineManager": null,
    "directReportsCount": 0,
    "work": {
      "legalEntity": { "id": "cmxi21jaw00027dnlpxc1gt8k", "name": "Shree Infra Consultants Private Limited" },
      "grade": { "id": "cmxi21jbk00127dnl50yhxaxl", "name": "S2" },
      "employmentType": { "id": "cmxi21jbn00187dnlxevt58sh", "name": "Permanent", "code": "PERM" },
      "costCentre": { "id": "cmxi21jb5000e7dnlhs9unzls", "name": "QS consultancy", "code": "CC-QS" },
      "contractorName": null, "workMode": "OFFICE", "biometricCode": "1007",
      "dateOfJoining": "2021-02-01", "confirmationDueDate": null, "confirmationDate": "2021-08-01",
      "probationStatus": "CONFIRMED", "noticeDays": 30, "dateOfExit": null
    },
    "personalContact": { "mobile": "9349922879", "altMobile": null, "personalEmail": "arjun.deshmukh98@gmail.com", "whatsappOptIn": true },
    "personal": {
      "dateOfBirth": "1988-07-18", "gender": "MALE", "maritalStatus": "SINGLE", "bloodGroup": "O+", "nationality": "Indian",
      "fatherOrSpouseName": "Dilip Deshmukh", "disabilityCategory": null,
      "currentAddress": { "line1": "A-701, Lodha Splendora", "line2": "Aundh", "city": "Pune", "district": null, "stateCode": "MH", "pincode": "411045" },
      "permanentAddress": { "…": "" }
    },
    "statutory": {
      "pan": { "visibility": "full", "value": "SPDPD1068H", "canReveal": false },
      "aadhaar": { "visibility": "last4", "value": "XXXX XXXX 1955", "canReveal": false },
      "uan": { "visibility": "full", "value": "100811389495", "canReveal": false },
      "prevPfMemberId": null, "esicIp": null,
      "pfApplicable": true, "esiApplicable": false, "ptApplicable": true, "vpfPercent": null
    },
    "bank": {
      "holderName": "Arjun Deshmukh",
      "accountNumber": { "visibility": "last4", "value": "XXXXXXXX4908", "canReveal": false },
      "ifsc": "SBIN000122", "bankName": "State Bank of India", "branchName": "Camp, Pune",
      "accountType": "SAVINGS", "paymentMode": "BANK_TRANSFER", "effectiveFrom": "2021-02-01"
    },
    "emergencyContacts": [ { "id": "cmxi21jdm004h7dnlsae7wi9b", "name": "Rajesh Deshmukh", "relationship": "Father", "mobile": "9800767154" } ]
  }
}
```

### PATCH /api/v1/me/profile

Only the fields an employee edits directly. Send just what changed; returns the updated profile. Every change is audited (before and after).

| Field | Rule |
|---|---|
| `preferredName` | up to 60 characters, `null` or `""` clears |
| `personalEmail` | valid email or `null` |
| `currentAddress` | `{ line1, line2?, city, district?, stateCode, pincode }` (state code like `MH`, 6-digit PIN) or `null` |
| `bloodGroup` | `A+ A- B+ B- AB+ AB- O+ O-` or `null` |
| `emergencyContacts` | up to 3 `{ name, relationship, mobile }` (10 digits starting 6-9); **replaces the whole list** |

Anything else (name, mobile, PAN, bank...) is rejected; those go through HR change requests on the web for now.

```
$ curl -s -X PATCH http://localhost:3000/api/v1/me/profile -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
    -d '{"preferredName":"Arjun D","bloodGroup":"B+","emergencyContacts":[{"name":"Rajesh Deshmukh","relationship":"Father","mobile":"9800767154"},{"name":"Sunita Deshmukh","relationship":"Mother","mobile":"9822012345"}]}'
{"data":{"…":"", "preferredName":"Arjun D","displayName":"Arjun D","personal":{"bloodGroup":"B+","…":""},"emergencyContacts":[{"name":"Rajesh Deshmukh",…},{"name":"Sunita Deshmukh",…}]}}

$ curl -s -X PATCH http://localhost:3000/api/v1/me/profile -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
    -d '{"bloodGroup":"Z+","personalEmail":"nope","emergencyContacts":[{"name":"","relationship":"Mother","mobile":"12345"}]}'
{"error":{"code":"validation_failed","message":"Some details need fixing. Check the highlighted fields.","fields":{
  "personalEmail":"Enter a valid email address.","bloodGroup":"Pick a blood group.",
  "emergencyContacts.0.name":"Enter a name.","emergencyContacts.0.mobile":"Mobile must be 10 digits starting 6-9."}}}

$ curl -s -X PATCH http://localhost:3000/api/v1/me/profile -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d '{"fullName":"X"}'
{"error":{"code":"validation_failed","message":"Some details need fixing. Check the highlighted fields.","fields":{"fullName":"This field isn't accepted here."}}}
```

### GET /api/v1/employees

Directory. Query: `q` (name, code, work email, designation, department or branch; HR can also search by mobile), `departmentId`, `branchId`, `status` (comma-separated; default active people; `DRAFT`/`EXITED` need `employee.view.all`), `cursor`, `limit` (1–100, default 25). Sorted by name. Each item is an `EmployeeSummary`.

```
$ curl -s 'http://localhost:3000/api/v1/employees?limit=3' -H "Authorization: Bearer $T"
{
  "data": [
    { "id": "cmxi21jfb00717dnlny6ayz3w", "code": "SIC0023", "fullName": "Aditya Joshi", "preferredName": "Aditya", "displayName": "Aditya", "photoUrl": null,
      "designation": { "id": "cmxi21jc7002h7dnl026w2vdv", "name": "Head of Department" },
      "department": { "id": "cmxi21jc100257dnljcgdh8df", "name": "Planning & Billing" },
      "branch": { "id": "cmxi21jb8000i7dnl67icoe69", "name": "Pune Head Office", "code": "PUN-HO" },
      "workEmail": "aditya.joshi@shreeinfra.in", "status": "ACTIVE" },
    { "id": "cmxi21jem00617dnlicep8zn8", "code": "SIC0017", "fullName": "Amol Kadam", "…": "" },
    { "id": "cmxi21jco003d7dnlne7rntks", "code": "SIC0001", "fullName": "Anil Mehta", "…": "" }
  ],
  "meta": { "nextCursor": "cmxi21jco003d7dnlne7rntks", "limit": 3, "total": 36 }
}

$ curl -s 'http://localhost:3000/api/v1/employees?limit=3&cursor=cmxi21jco003d7dnlne7rntks' -H "Authorization: Bearer $T"
# -> Arjun Deshmukh, Bhavesh Solanki, Deepa Iyer; meta.nextCursor = "cmxi21jdf00477dnlrkpcl32t"

$ curl -s 'http://localhost:3000/api/v1/employees?q=qs&limit=50' -H "Authorization: Bearer $T"
# -> 8 people in the two QS departments; meta.nextCursor = null

$ curl -s 'http://localhost:3000/api/v1/employees?status=EXITED' -H "Authorization: Bearer $T"     # as Arjun
{"error":{"code":"forbidden","message":"Only HR can list draft or exited employees."}}
```

Fetch the next page with `cursor=meta.nextCursor` until it is `null`.

### GET /api/v1/employees/:id

One profile. Which groups you get depends on `access`; sensitive values are masked per section 4.

Arjun (Employee) opening his supervisor gets directory level only:

```
$ curl -s http://localhost:3000/api/v1/employees/cmxi21jdf00477dnlrkpcl32t -H "Authorization: Bearer $T"
{
  "data": {
    "id": "cmxi21jdf00477dnlrkpcl32t", "code": "SIC0006", "fullName": "Deepa Iyer", "preferredName": "Deepa", "displayName": "Deepa", "photoUrl": null,
    "designation": { "id": "cmxi21jc9002l7dnlhbyethxl", "name": "Senior Quantity Surveyor" },
    "department": { "id": "cmxi21jbz00217dnl60sd3yj9", "name": "QS: Commercial" },
    "branch": { "id": "cmxi21jb8000i7dnl67icoe69", "name": "Pune Head Office", "code": "PUN-HO" },
    "workEmail": "deepa.iyer@shreeinfra.in", "status": "ACTIVE",
    "access": "directory", "isSelf": false,
    "reportingManager": { "id": "cmxi21jda00417dnlea1g0rgw", "code": "SIC0005", "fullName": "Ravi Kumar", "displayName": "Ravi", "photoUrl": null, "designation": "Head of Department" },
    "dottedLineManager": null, "directReportsCount": 3,
    "work": null, "personalContact": null, "personal": null, "statutory": null, "bank": null, "emergencyContacts": null
  }
}
```

The same profile opened by Anil (MD): `access: "full"`, PAN masked, bank masked:

```
"statutory": {
  "pan": { "visibility": "masked", "value": "XXXXXX612J", "canReveal": true },
  "aadhaar": { "visibility": "last4", "value": "XXXX XXXX 9256", "canReveal": false },
  "uan": { "visibility": "full", "value": "109488740036", "canReveal": false },
  "prevPfMemberId": null, "esicIp": null, "pfApplicable": true, "esiApplicable": false, "ptApplicable": true, "vpfPercent": null
},
"bank": {
  "holderName": "Deepa Iyer",
  "accountNumber": { "visibility": "masked", "value": "XXXXXXXX4739", "canReveal": false },
  "ifsc": "HDFC000152", "bankName": "HDFC Bank", "branchName": "Baner, Pune", "accountType": "SAVINGS", "paymentMode": "BANK_TRANSFER", "effectiveFrom": "2018-04-02"
}
```

Priya (HR Admin) sees the full PAN and a masked bank number with `canReveal: true`; Kavita (Payroll Admin) sees both in full. Deepa opening Arjun (her team) gets `access: "work"`: `work`, `personalContact` and `emergencyContacts`, but `personal`, `statutory` and `bank` are `null`. The Auditor gets directory level. An unknown ID, another company's ID, or a draft/exited person (without HR access) gives `404`.

### GET /api/v1/team

The supervisor's Team tab: my reports (direct only, or all levels below me when the company setting `managerScopeAllLevels` is on, as in the demo), plus dotted-line reports. Members are sorted by `depth`, then name. `mobile` is filled for my own team (for call / WhatsApp buttons).

```
$ curl -s http://localhost:3000/api/v1/team -H "Authorization: Bearer $DEEPA_TOKEN"
{
  "data": {
    "scope": "all_levels",
    "members": [
      { "id": "cmxi21jdk004d7dnlwvbdg2vb", "code": "SIC0007", "fullName": "Arjun Deshmukh", "displayName": "Arjun", "…summary fields…": "",
        "reportingManagerId": "cmxi21jdf00477dnlrkpcl32t", "depth": 1, "directReportsCount": 0, "workMode": "OFFICE", "mobile": "9349922879" },
      { "fullName": "Meera Shah", "depth": 1, "…": "" },
      { "fullName": "Rohit Pawar", "depth": 1, "workMode": "ON_SITE", "…": "" }
    ],
    "dottedLine": []
  }
}

$ curl -s -i http://localhost:3000/api/v1/team -H "Authorization: Bearer $T"     # Arjun has no reports
HTTP/1.1 403 Forbidden
{"error":{"code":"forbidden","message":"You don't have access to this. Ask HR Admin if you need it."}}
```

Anil (MD, all levels) gets 35 members at depths 1–3.

### GET /api/v1/org-chart?view=reporting|department

A serialisable forest (`roots`, each with `children`), active people only. `view=reporting` (default) follows reporting lines; children are ordered by designation level, then name.

```
$ curl -s http://localhost:3000/api/v1/org-chart -H "Authorization: Bearer $T"
{"data":{"view":"reporting","total":36,"roots":[
  {"id":"cmxi21jco003d7dnlne7rntks","code":"SIC0001","fullName":"Anil Mehta","displayName":"Anil","photoUrl":null,
   "designation":{"id":"…","name":"Managing Director"},"department":{"id":"…","name":"Management"},"branch":{"id":"…","name":"Pune Head Office"},
   "managerId":null,
   "children":[
     {"fullName":"Hitesh Patel","designation":{"name":"Partner"},"children":[{"fullName":"Jignesh Desai","children":[…]}],"…":""},
     {"fullName":"Ravi Kumar","designation":{"name":"Head of Department"},"children":[
        {"fullName":"Deepa Iyer","children":[{"fullName":"Arjun Deshmukh","children":[]},{"fullName":"Meera Shah"},{"fullName":"Rohit Pawar"}]},
        {"fullName":"Sneha Gokhale","children":[…]}]},
     "…"
   ]}
]}}
```

`view=department` gives the department tree with head, headcount and members:

```
$ curl -s 'http://localhost:3000/api/v1/org-chart?view=department' -H "Authorization: Bearer $T"
{"data":{"view":"department","total":36,"roots":[
  {"id":"cmxi21jbx001x7dnlj4ht40z0","code":"QS","name":"Quantity Surveying","parentId":null,
   "head":{"id":"cmxi21jda00417dnlea1g0rgw","code":"SIC0005","fullName":"Ravi Kumar","displayName":"Ravi","photoUrl":null,"designation":"Head of Department"},
   "headcount":1,"members":[{"fullName":"Ravi Kumar","…":""}],
   "children":[
     {"id":"cmxi21jbz00217dnl60sd3yj9","code":"QS-COM","name":"QS: Commercial","parentId":"cmxi21jbx001x7dnlj4ht40z0",
      "head":{"fullName":"Deepa Iyer","…":""},"headcount":4,"members":[{"fullName":"Deepa Iyer"},{"fullName":"Arjun Deshmukh"},"…"],"children":[]},
     {"code":"QS-RES","name":"QS: Residential","headcount":4,"…":""}
   ]},
  "… Accounts, Civil Works, HR & Admin, Management, Planning & Billing, Procurement, Site Execution"
]}}
```

### GET /api/v1/masters

Active master data for pickers and filters: `id`, `name`, `code` (`null` where the master has no code). Departments also carry `parentId`; designations are ordered by level, grades by rank.

```
$ curl -s http://localhost:3000/api/v1/masters -H "Authorization: Bearer $T"
{"data":{
  "departments":[{"id":"cmxi21jc200277dnlssv9803j","name":"Accounts","code":"ACC","parentId":null},"… 10 in all"],
  "designations":[{"id":"…","name":"Managing Director","code":"MD"},"… 17"],
  "branches":[{"id":"cmxi21jbd000q7dnl1rt7azho","name":"Ahmedabad Office","code":"AMD-HO"},{"id":"cmxi21jbe000s7dnln9vta3f1","name":"Bengaluru Store","code":"BLR-WH"},"… 6"],
  "legalEntities":[{"id":"cmxi21jaw00027dnlpxc1gt8k","name":"Shree Infra Consultants Private Limited","code":null},{"name":"Shree Buildtech LLP","…":""}],
  "employmentTypes":[{"id":"…","name":"Contract","code":"CONT"},"… 6"],
  "grades":[{"id":"cmxi21jbg000u7dnlkc7j8gxd","name":"D1","code":null},{"id":"cmxi21jbh000w7dnl8a5gdw2m","name":"M3","code":null},"… 7"]
}}
```

### GET /api/v1/modules

Which modules are live in the API and which are coming soon, so every screen shows "Coming soon" the same way. `available` says whether the person's roles will give them the module.

```
$ curl -s http://localhost:3000/api/v1/modules -H "Authorization: Bearer $T"     # Arjun
{"data":{"modules":[
  {"key":"people","name":"People","status":"live","description":"Directory and profiles.","available":true},
  {"key":"org_chart","name":"Org chart","status":"live","description":"Reporting lines and departments.","available":true},
  {"key":"profile","name":"My profile","status":"live","description":"Your details, emergency contacts and signed-in devices.","available":true},
  {"key":"attendance","name":"Attendance","status":"coming_soon","description":"Punch in and out with location, team attendance, regularisation.","available":true},
  {"key":"leave","name":"Leave","status":"coming_soon","…":"","available":true},
  {"key":"timesheets","name":"Timesheets","status":"coming_soon","…":"","available":true},
  {"key":"tasks","name":"Tasks","status":"coming_soon","…":"","available":true},
  {"key":"payroll","name":"Payroll","status":"coming_soon","…":"","available":true},
  {"key":"assets","name":"Assets","status":"coming_soon","…":"","available":true},
  {"key":"reports","name":"Reports","status":"coming_soon","…":"","available":false}
]}}
```

### Unknown paths

```
$ curl -s http://localhost:3000/api/v1/nope
{"error":{"code":"not_found","message":"That API endpoint wasn't found."}}
```

## 6. Using the shared client

```ts
import * as SecureStore from "expo-secure-store";
import { createApiClient, ApiClientError } from "./shared"; // copy of src/shared

const api = createApiClient({
  baseUrl: "http://192.168.1.20:3000",
  getToken: () => SecureStore.getItemAsync("hrms_token"),
  deviceName: "Arjun's Pixel 8",
  onUnauthorized: () => signOutLocally(),
  validate: __DEV__, // check responses against the zod schemas while developing
});

try {
  const session = await api.auth.login({ identifier: "arjun.deshmukh@shreeinfra.in", password: "Demo@1234" });
  await SecureStore.setItemAsync("hrms_token", session.token);
  const me = await api.me();
  const { items, meta } = await api.employees({ q: "qs", limit: 25 });
  const deepa = await api.employee(items[0].id);
} catch (e) {
  if (e instanceof ApiClientError) showToast(e.message); // e.status, e.code, e.fields
}
```

Methods: `health`, `auth.login`, `auth.requestOtp`, `auth.verifyOtp`, `auth.logout`, `auth.sessions`, `auth.revokeSession`, `me`, `profile`, `updateProfile`, `employees`, `employee`, `team`, `orgChart`, `masters`, `modules`. Types to use in screens: `LoginResponse`, `MeResponse`, `EmployeeSummary`, `EmployeeDetail`, `SensitiveValue`, `TeamResponse`, `OrgNode`, `DepartmentNode`, `Masters`, `ModuleInfo`, `SessionInfo`, `ApiError`, `AppRole`, `Permission`, `ROLE_LABEL`.

## 7. Demo logins

Password `Demo@1234` for all (seeded demo data). Each account's mobile number also works for OTP sign-in (it is the `phone` in the sign-in response).

| Email | Role(s) | Good for testing |
|---|---|---|
| anil.mehta@shreeinfra.in | MD (+ Supervisor) | Masked PAN/bank, MD tabs, whole company as team |
| priya.nair@shreeinfra.in | HR Admin | Full PAN, draft/exited people, mobile search |
| neha.kulkarni@shreeinfra.in | HR Admin without salary | Bank hidden |
| kavita.joshi@shreeinfra.in | Payroll Admin | Full bank number |
| rakesh@bansalassociates.in | Auditor, no employee record | Directory-level only, no profile |
| ravi.kumar@shreeinfra.in | Supervisor (QS head) | Team on several levels, dotted-line report |
| deepa.iyer@shreeinfra.in | Supervisor | Team tab with 3 people |
| arjun.deshmukh@shreeinfra.in | Employee | Self-service, directory view of others |
| mahesh.jadhav@shreeinfra.in | Site supervisor | Site branch with geofence |
| santosh.shinde@shreeinfra.in | Site engineer | Employee on a project site |

## 8. Coming next

Not built in v1 yet; `GET /modules` reports them as `coming_soon` and `nav` marks their tabs and quick actions `comingSoon: true`.

- **Attendance:** punch in/out with GPS against `branch.latitude/longitude/geofenceRadiusM`, selfie, today's status, team attendance, regularisation requests. Device punches come from eSSL eBioServer (webhook + SOAP backstop) and will appear in the same day records.
- **Leave:** balances, apply, cancel, approve/reject, holiday calendar.
- **Tasks:** my tasks, update status, assign (supervisors), team board.
- **Timesheets:** log hours per project, submit, approve.
- **Also later:** approvals inbox, payslips and Form 16, assets, reports, reveal of masked values (audited), change password, profile change requests for HR-approved fields (mobile, address proof, bank, PAN), photo upload, push notification device tokens, offline digital ID card.
