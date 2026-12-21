# HRMS API v1: Attendance

Endpoints the mobile app uses for attendance: my month, one day, phone punches, regularisations and the
team's day. General rules (base URL, tokens, the `{ data }` / `{ error }` envelope, paging) are in
[../api-v1.md](../api-v1.md). Request and response types are in `src/shared/attendance.ts` (zod schemas,
shared with the app). All examples use made-up people and numbers.

## Conventions

- **Auth.** Every call needs `Authorization: Bearer <token>` from `POST /api/v1/auth/login` or the OTP sign-in.
  The web cookie is not accepted here.
- **Dates** are `YYYY-MM-DD`, **months** `YYYY-MM`, both in India time (IST).
- **Times of day** (punches, first in, last out) are IST wall clock without an offset: `"2026-12-10T09:42:00"`.
  Show them as they are; don't convert them to the phone's zone. Instants such as `createdAt` are ISO 8601 UTC
  (`"2026-12-10T04:12:00.000Z"`).
- **Attendance date** is the date the shift starts. A night shift that ends at 06:00 on the 11th belongs to the
  10th, and its out punch shows on the 10th.
- Reading a month, a day or the team's day first works out any days still waiting to be recalculated, so a
  punch or an approval made a moment ago is already reflected.

## Permissions

| Endpoint | Who |
|---|---|
| `GET /attendance/month`, `GET /attendance/day` | `attendance.self` for me; `attendance.team` for people who report to me; `attendance.all` for anyone |
| `GET /attendance/regularisations` | `attendance.self` (my own requests) |
| `POST /attendance/regularisations` | `attendance.self` for me; managers (`attendance.team`) and HR (`attendance.manage`) can mark someone else |
| `POST /attendance/regularisations/{id}/withdraw` | the person who raised it (pending only); HR can reverse an approved one |
| `GET /attendance/team/today` | `attendance.team` (my team) or `attendance.all` (everyone) |
| `GET /attendance/punch-settings`, `POST /attendance/selfies`, `POST /attendance/mobile-punch` | any signed-in employee; phone punching must be switched on for them |
| `GET /attendance/selfies/{id}` | the employee, their managers (`attendance.team`), HR (`attendance.all`) and the approvers of that punch |
| `GET /me/shift` | `attendance.self` |

An account without an employee record (for example an external auditor) gets `404 no_employee` from the
"me" endpoints.

## Errors

The usual envelope: `{ "error": { "code": "...", "message": "...", "fields": { ... } } }`. Show `message` to the
person; it is written for them.

| Status | Code | When |
|---|---|---|
| 400 | `bad_request` | Body isn't valid JSON |
| 401 | `unauthenticated` | No token, expired or signed out |
| 403 | `forbidden` | The role can't do this, the person isn't in my team, or phone punching is off for me |
| 404 | `not_found` / `no_employee` | Unknown id; account without an employee record |
| 409 | `conflict` | Request already approved (ask HR), month locked for payroll, punch id reused by someone else |
| 422 | `validation_failed` | Field checks failed (see `fields`), or a rule said no (outside the 7-day window, over the limit) |
| 422 | `outside_geofence` | Phone punch outside every allowed location and the branch refuses those. Nothing stored |
| 422 | `mock_location` | The phone reported a faked location and the company refuses those. Nothing stored; HR is alerted |
| 422 | `selfie_required` | The branch needs a selfie with each phone punch |
| 422 | `invalid_punch_time` | Phone time in the future, or older than the company's offline limit (offline outbox too old) |

---

## GET /api/v1/attendance/month

`?month=YYYY-MM` (default: this month) and, for managers and HR, `&employeeId=`.

Every day of the month, in order. Days after `today` have `status: null`.

```
$ curl -s 'https://hrms.example.in/api/v1/attendance/month?month=2026-12' -H "Authorization: Bearer $T"
```

```json
{
  "data": {
    "employee": { "id": "emp_7", "fullName": "Ravi Kulkarni", "code": "E0007", "photoUrl": null, "designation": "Site Engineer", "branch": "Pune Head Office" },
    "month": "2026-12",
    "today": "2026-12-11",
    "locked": false,
    "days": [
      {
        "date": "2026-12-02",
        "status": "PRESENT",
        "letter": "P",
        "label": "Present",
        "code": "P",
        "firstHalf": "PRESENT",
        "secondHalf": "PRESENT",
        "firstIn": "2026-12-02T10:07:00",
        "lastOut": "2026-12-02T19:06:00",
        "workedMinutes": 539,
        "lateMinutes": 37,
        "earlyOutMinutes": 0,
        "otMinutes": 0,
        "payable": 1,
        "flags": ["LATE"],
        "shift": { "id": "sh_gen", "code": "GEN", "name": "General", "start": "09:30", "end": "18:30", "colour": "#0B6E73" },
        "holidayName": null,
        "leaveCode": null,
        "pendingRegularisationId": null,
        "remarks": []
      },
      {
        "date": "2026-12-03",
        "status": "ON_LEAVE", "letter": "SL", "label": "On leave", "code": "SL",
        "firstHalf": "ON_LEAVE", "secondHalf": "ON_LEAVE", "firstIn": null, "lastOut": null,
        "workedMinutes": 0, "lateMinutes": 0, "earlyOutMinutes": 0, "otMinutes": 0, "payable": 1,
        "flags": [], "shift": null, "holidayName": null, "leaveCode": "SL", "pendingRegularisationId": null, "remarks": []
      },
      {
        "date": "2026-12-09",
        "status": "MISSED_PUNCH", "letter": "MP", "label": "Missed punch", "code": "MP",
        "firstHalf": null, "secondHalf": null, "firstIn": "2026-12-09T09:28:00", "lastOut": null,
        "workedMinutes": 0, "lateMinutes": 0, "earlyOutMinutes": 0, "otMinutes": 0, "payable": 0,
        "flags": ["MISSED_PUNCH", "PENDING_FIX"], "shift": { "id": "sh_gen", "code": "GEN", "name": "General", "start": "09:30", "end": "18:30", "colour": "#0B6E73" },
        "holidayName": null, "leaveCode": null, "pendingRegularisationId": "reg_41", "remarks": []
      }
    ],
    "summary": {
      "present": 7, "absent": 0, "halfDay": 0, "missedPunch": 1, "leave": 1, "weeklyOff": 1, "holiday": 0, "onDuty": 0,
      "late": 1, "earlyOut": 0, "otMinutes": 45, "payableDays": 9, "lopDays": 1, "workingDays": 9, "avgWorkedMinutes": 552
    }
  }
}
```

- `letter` is what the calendar cell shows (`P`, `A`, `HD`, `MP`, `WO`, `H`, `OD`, `WFH`; leave shows its type code
  such as `CL`, `SL`). `ATTENDANCE_STATUS_META` in the shared file has the letters and labels.
- `flags`: `LATE`, `EARLY_OUT`, `MISSED_PUNCH`, `IN_PROGRESS` (today's shift is still running, so a single punch
  isn't a missed punch yet), `REGULARISED`, `LOCKED` (closed for payroll), `PENDING_FIX` (a regularisation
  waits; draw the cell with a dashed border), `PENDING_PUNCH` (a phone punch waits for approval).
- `payable` is 1, 0.5 or 0.

## GET /api/v1/attendance/day

`?date=YYYY-MM-DD` (required) and, for managers and HR, `&employeeId=`.

The day (same shape as in the month), every punch, and the requests that cover the day.

```json
{
  "data": {
    "employee": { "id": "emp_7", "fullName": "Ravi Kulkarni", "code": "E0007", "photoUrl": null, "designation": "Site Engineer", "branch": "Pune Head Office" },
    "day": { "date": "2026-12-09", "status": "MISSED_PUNCH", "letter": "MP", "...": "as above" },
    "punches": [
      { "id": "raw_901", "at": "2026-12-09T09:28:14", "direction": null, "source": "DEVICE", "where": "Reception, Pune HO", "counted": true, "note": null, "flags": [], "selfieId": null },
      { "id": "raw_917", "at": "2026-12-09T13:02:40", "direction": null, "source": "DEVICE", "where": "Server room door", "counted": false, "note": "Door machine, not counted", "flags": [], "selfieId": null },
      { "id": "raw_930", "at": "2026-12-09T18:51:03", "direction": "OUT", "source": "MOBILE", "where": "Outside Pune HO", "counted": false, "note": "Waiting for approval", "flags": ["OUTSIDE_GEOFENCE"], "selfieId": "cmxsel01" }
    ],
    "requests": [
      { "id": "reg_41", "kind": "FIX_PUNCH", "status": "PENDING", "reason": "Forgot to punch", "createdAt": "2026-12-10T03:10:00.000Z", "inTime": null, "outTime": "2026-12-09T18:45:00", "decisionComment": null }
    ],
    "canRegularise": true
  }
}
```

`source`: `DEVICE` (biometric machine), `MOBILE` (phone), `MANUAL` (added by an approved fix). `counted: false`
punches are shown but don't change the day: door or canteen machines, phone punches waiting for approval or not
approved, and punches an approved fix told the engine to ignore. `selfieId` is the selfie taken with a phone
punch (fetch it with `GET /api/v1/attendance/selfies/{selfieId}`).

## GET /api/v1/attendance/regularisations

`?month=YYYY-MM` (requests whose first day is in that month) and `&status=PENDING|APPROVED|REJECTED|WITHDRAWN|ALL`.
My own requests, newest first, plus the numbers the "Regularise" sheet needs.

```json
{
  "data": {
    "items": [
      {
        "id": "reg_41", "kind": "FIX_PUNCH", "kindLabel": "Fix punches", "fromDate": "2026-12-09", "toDate": "2026-12-09", "halfDay": "FULL",
        "inTime": null, "outTime": "2026-12-09T18:45:00", "requestedStatus": null, "reason": "Forgot to punch", "note": null,
        "status": "PENDING", "createdAt": "2026-12-10T03:10:00.000Z", "decidedAt": null, "decisionComment": null, "waitingOn": ["Sunita"]
      }
    ],
    "monthlyLimit": 3,
    "usedThisMonth": 1,
    "windowDays": 7,
    "goesTo": "Sunita"
  }
}
```

## POST /api/v1/attendance/regularisations

Raise a request. Body (`RegularisationRequestSchema`, unknown fields are refused):

| Field | Notes |
|---|---|
| `kind` | `FIX_PUNCH` (add a missing in and/or out time), `ON_DUTY` (worked away: site or client visit), `WFH`, `EXEMPT` (count as present with a reason), `MARK_STATUS` (managers and HR only) |
| `fromDate`, `toDate` | `toDate` for ranges (on duty, WFH); defaults to `fromDate` |
| `halfDay` | `FULL` (default), `FIRST`, `SECOND` |
| `inTime`, `outTime` | `"HH:mm"` IST, for `FIX_PUNCH`; `outNextDay: true` when the out time is after midnight (night shift) |
| `requestedStatus` | `PRESENT`, `HALF_DAY`, `ABSENT`, `ON_DUTY`, for `MARK_STATUS` |
| `reason` | One of `REGULARISATION_REASONS` ("Forgot to punch", "Machine not working", ...), up to 80 characters |
| `note` | Optional, up to 500 characters |
| `employeeId` | Managers and HR: who it is for. Default: me |

```
$ curl -s -X POST https://hrms.example.in/api/v1/attendance/regularisations -H "Authorization: Bearer $T" \
    -H 'Content-Type: application/json' \
    -d '{"kind":"FIX_PUNCH","fromDate":"2026-12-09","outTime":"18:45","reason":"Forgot to punch"}'
```

`201`:

```json
{ "data": { "id": "reg_41", "status": "PENDING", "goesTo": "Sunita", "warnings": ["2nd regularisation this month"], "message": "Sent to Sunita." } }
```

- It goes to the reporting manager. With no manager, or when the person is over the monthly limit, it goes to HR
  (as a second step after the manager when over the limit). `goesTo` says who.
- A day can be fixed up to `windowDays` days after it (default 7); older days return `422 validation_failed`
  with a message to ask HR.
- A manager marking their team, or HR, gets `status: "APPROVED"`: it applies at once.

## POST /api/v1/attendance/regularisations/{id}/withdraw

Withdraw my pending request. No body. `200 { "data": { "id": "reg_41", "message": "Withdrawn." } }`.
An already closed request answers `200` with "This request is already closed."; an approved one answers
`409 conflict` (ask HR). HR withdrawing an approved request reverses it and the day is recalculated, unless the
month is locked (`409`).

## GET /api/v1/attendance/team/today

`?date=YYYY-MM-DD` (default today). My reports (or, for HR, everyone) on one day, in the groups the Team screen
shows. `LATE` is sorted by minutes late, the latest first.

```json
{
  "data": {
    "date": "2026-12-11",
    "today": "2026-12-11",
    "scope": "team",
    "total": 4,
    "counts": { "NOT_PUNCHED": 1, "LATE": 1, "PRESENT": 1, "ON_LEAVE": 1, "OFF": 0 },
    "groups": {
      "NOT_PUNCHED": [
        { "id": "emp_21", "fullName": "Nitin Gaikwad", "code": "E0021", "photoUrl": null, "designation": "Foreman", "branch": "Hinjewadi site",
          "status": null, "letter": "", "firstIn": null, "lastOut": null, "lateMinutes": 0, "workedMinutes": 0,
          "shift": { "id": "sh_site", "code": "SITE", "name": "Site day", "start": "08:00", "end": "17:00", "colour": "#B45309" },
          "leaveCode": null, "pending": false, "inProgress": false }
      ],
      "LATE": [
        { "id": "emp_22", "fullName": "Rahul More", "code": "E0022", "photoUrl": null, "designation": "Mason", "branch": "Hinjewadi site",
          "status": "PRESENT", "letter": "P", "firstIn": "2026-12-11T08:41:00", "lastOut": null, "lateMinutes": 41, "workedMinutes": 0,
          "shift": { "id": "sh_site", "code": "SITE", "name": "Site day", "start": "08:00", "end": "17:00", "colour": "#B45309" },
          "leaveCode": null, "pending": true, "inProgress": true }
      ],
      "PRESENT": [ "..." ],
      "ON_LEAVE": [ "..." ],
      "OFF": []
    }
  }
}
```

`pending` means a fix or a phone punch for that day waits for approval. `ON_LEAVE` also holds on duty and work
from home; `OFF` holds weekly offs and holidays.

---

## Phone punch

### GET /api/v1/attendance/punch-settings

Call before showing the punch button: whether phone punching is on for me, whether a selfie is needed, my
allowed locations, what happens outside them, and today's punches. See `PunchSettingsSchema`.

```json
{
  "data": {
    "date": "2026-12-11",
    "effectiveSource": "BOTH",
    "sourceFrom": "BRANCH",
    "phonePunchAllowed": true,
    "selfieRequired": true,
    "outsidePolicy": "APPROVAL",
    "approvalMode": "ANY_ONE",
    "hasAssignedLocations": true,
    "geofences": [
      { "id": "gf_1", "name": "Hinjewadi site", "lat": 18.5913, "lng": 73.7389, "radiusM": 300, "origin": "ASSIGNED" }
    ],
    "offlineMaxDays": 7,
    "todayPunches": [
      { "id": "raw_990", "at": "2026-12-11T02:55:10.000Z", "punchLocal": "2026-12-11T08:25:10", "direction": "IN", "source": "PHONE", "insideGeofence": true, "status": "AUTO_APPROVED" }
    ],
    "message": "Punches inside your locations are approved straight away. Others go to your manager and HR."
  }
}
```

### POST /api/v1/attendance/selfies

Upload the selfie first, then send its id with the punch. Send the photo as `multipart/form-data` with the field
`file` (and optionally `capturedAt`, ISO time), or as the raw body with `Content-Type: image/jpeg` (or png, webp).
JPEG, PNG or WebP, at most 1.5 MB; the type is read from the file itself. Compress on the phone (about 640 px, 70%
quality is plenty).

```json
{ "data": { "selfieId": "cmxsel01", "expiresAt": "2026-12-11T08:40:10.000Z", "mimeType": "image/jpeg", "sizeBytes": 48211 } }
```

The id works for one punch, by the same person, until `expiresAt` (15 minutes). Errors: `413 validation_failed`
(too large), `422 validation_failed` (not a photo), `429 rate_limited` (more than 30 unused selfies in an hour).
Selfies never used for a punch are deleted after a day.

### GET /api/v1/attendance/selfies/{id}

The photo itself (`image/jpeg`, `image/png` or `image/webp`), for the employee, their managers, HR and the
approvers of that punch. Anyone else, and an unknown id, gets `404 not_found`. The web app shows the same photo at
`/attendance/selfies/{id}` (session cookie) beside each phone punch.

### POST /api/v1/attendance/mobile-punch

```json
{
  "clientMutationId": "6f1c2d1e-8a7b-4c39-9a51-2f0b1d7e4c11",
  "lat": 18.59131,
  "lng": 73.73902,
  "accuracyM": 14,
  "clientAt": "2026-12-11T08:25:10+05:30",
  "direction": "IN",
  "selfieDocumentId": "cmxsel01",
  "isMockLocation": false,
  "note": "At the client office",
  "savedOffline": false,
  "elapsedAtTapMs": 81234567,
  "elapsedAtSendMs": 81236012
}
```

- `clientMutationId` is the app's outbox id. Sending the same id again never creates a second punch: the answer is
  `200` with `result: "DUPLICATE"` and the stored punch. A new punch answers `201` with `result: "APPLIED"`.
- `clientAt` is the phone's time when the button was pressed. Punches queued offline are accepted for up to
  `offlineMaxDays` from `punch-settings` (HR sets 1 to 7 days, default 7).
- Sites with no network: save the punch (and the selfie file) on the phone, then upload the selfie and send the
  punch when the network is back, with `savedOffline: true`. Keep the same `clientMutationId` for every retry.
- `elapsedAtTapMs` and `elapsedAtSendMs`: the phone's time since boot (Android `SystemClock.elapsedRealtime()`,
  iOS `ProcessInfo.systemUptime` in ms) at the tap and when sending. Send both, from the same boot; if the phone
  restarted before sending, leave both out. The server works out the real tap time from them, and when the phone
  clock is off by more than 5 minutes it records the punch at the real time with the flag `CLOCK_CHANGED`.
- Other checks on every punch: `IMPOSSIBLE_TRAVEL` (too far from the person's nearest other phone punch within 6
  hours to have got there), `SAME_SPOT` (exactly the same coordinates as a punch on another day) and
  `ZERO_ACCURACY` (accuracy reported as 0 m). By default these punches are kept but sent to the manager and HR
  (`status: "PENDING_APPROVAL"`); HR can choose to only flag them. HR sees them under Attendance > Phone punch checks.
- `isMockLocation`: send what the phone's location API reports (Android `isMock` / `isFromMockProvider`, iOS
  `sourceInformation.isSimulatedBySoftware`).

Response:

```json
{
  "data": {
    "result": "APPLIED",
    "rawPunchId": "raw_990",
    "punchLocal": "2026-12-11T08:25:10",
    "direction": "IN",
    "insideGeofence": true,
    "geofence": { "id": "gf_1", "name": "Hinjewadi site" },
    "outsideByM": 0,
    "status": "AUTO_APPROVED",
    "approvalRequestId": null,
    "flags": [],
    "message": "Punch recorded at Hinjewadi site."
  }
}
```

#### Where the punch is, and who approves it

1. The allowed locations are the person's **assigned** punch locations valid today; with none assigned, their
   **branch's** locations. A small GPS error (up to 50 m of the reported accuracy) is forgiven at the edge.
2. **Inside an allowed location**: stored and approved straight away (`status: "AUTO_APPROVED"`).
3. **Outside every allowed location**:
   - With assigned locations, or when the branch is set to "Allow and send for approval": the punch is stored
     with the flag `OUTSIDE_GEOFENCE` and sent for approval to the **reporting manager and HR** (every HR Admin).
     `status: "PENDING_APPROVAL"`, `approvalRequestId` set, `outsideByM` says how far outside. The company
     setting `approvalMode` decides whether either one may approve (`ANY_ONE`) or both must (`BOTH`). Until it is
     approved the punch shows on the day with `counted: false`; once approved the day is recalculated.
   - When the branch refuses outside punches and the person has no assigned locations: `422 outside_geofence`,
     nothing is stored.

   ```json
   { "error": { "code": "outside_geofence", "message": "You are 1.1 km outside Pune HO (allowed 200 m). Punch not recorded." } }
   ```

4. **Faked location** (`isMockLocation: true`): HR always gets an alert. What happens to the punch is a company
   setting:
   - "Refuse and alert HR" (the default): `422 mock_location`, nothing stored.

     ```json
     { "error": { "code": "mock_location", "message": "Your phone is reporting a faked location, so the punch wasn't recorded. Turn off any location-changing app and try again. HR has been told." } }
     ```

   - "Record it and send for approval": stored with the flag `MOCK_LOCATION` and sent to the manager and HR,
     even when the reported point is inside a location (`status: "PENDING_APPROVAL"`).

Other refusals: `403 forbidden` when phone punching is off for the person (machine only), `422 selfie_required` (no selfie, or the selfie is someone else's, already used or over 15 minutes old),
`422 invalid_punch_time`, `409 conflict` when another person already used the `clientMutationId`.

## GET /api/v1/me/shift

`?from=YYYY-MM-DD&to=YYYY-MM-DD` (default: this week, Monday to Sunday). My roster: one entry per day with the
shift, weekly off and start/end. See `MyRosterResponseSchema` in `src/shared/shifts.ts`.

```json
{
  "data": {
    "from": "2026-12-07",
    "to": "2026-12-13",
    "days": [
      { "date": "2026-12-07", "label": "Mon, 7 Dec", "isWeeklyOff": false, "isHalfDayOff": false, "source": "PLAN",
        "shift": { "id": "sh_gen", "code": "GEN", "name": "General", "timingsLabel": "9:30 AM – 6:30 PM", "...": "ShiftSummary" },
        "startsAt": "2026-12-07T09:30", "endsAt": "2026-12-07T18:30" },
      { "date": "2026-12-13", "label": "Sun, 13 Dec", "isWeeklyOff": true, "isHalfDayOff": false, "source": "PLAN", "shift": null, "startsAt": null, "endsAt": null }
    ]
  }
}
```

## Where machine punches come from

Biometric machines report to eBioServer in the office. A small relay program on an office PC forwards new punches
over HTTPS every few minutes (or eBioServer pushes them straight to the cloud, for an install with HTTPS). HR sets
this up under **Devices & punching**. The app doesn't need to do anything: machine punches appear in the month
and day views once they arrive and the day is recalculated.
