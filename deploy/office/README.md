# Copy older punches from eBioServer (office PC)

eBioServer's webhook only pushes new punches, so days from before the webhook link was set are copied once
with `ebioserver-backfill.ps1`. It runs on the office PC where eBioServer is installed, reads each day with
eBioServer's own web API (`GetDeviceLogs`, on this PC only) and sends it to
`POST /api/integrations/ebioserver/backfill/<webhook token>`.

```powershell
powershell -ExecutionPolicy Bypass -File .\ebioserver-backfill.ps1 -Link "<webhook link from Devices>" -From 2026-11-01
```

- It asks for the eBioServer user name and password; they stay on the PC.
- It reads a recent day first and shows what would be stored; nothing is saved until you type `Y`.
- Safe to run again: punches already stored (live or by an earlier run) are skipped, because every source uses
  the same key (tenant, machine code, punch time).
- Punches for machine codes not yet on an employee are stored and listed; add the Machine ID, then run it again
  so those days are worked out.
- Days in a month locked for payroll are stored but not changed until the month is reopened.
- Each run shows on Devices > Sync log as "Back-fill of older punches"; each day's raw answer is kept in
  `.\ebio-backfill\` beside the script.
