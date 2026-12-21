<#
  Copies older punches from eBioServer into PeopleNexa, one day at a time.

  Run it on the office PC where eBioServer is installed (Windows PowerShell 5.1 or later, nothing to install):

    powershell -ExecutionPolicy Bypass -File .\ebioserver-backfill.ps1 -Link "<webhook link from Devices>" -From 2026-11-01

  What it does:
    1. Finds eBioServer's web service on this PC (or uses -EbioUrl).
    2. Asks for the eBioServer user name and password (kept in memory only, never sent to PeopleNexa).
    3. Reads one recent day as a test and shows what PeopleNexa would store. Nothing is saved until you type Y.
    4. Reads each day from -From to -To with eBioServer's GetDeviceLogs and sends it to PeopleNexa.
       Punches already in PeopleNexa (sent live, or by an earlier run) are skipped, so it is safe to run again.
    5. Keeps a copy of each day's answer in .\ebio-backfill\ next to this script.

  Only reads from eBioServer: it never changes anything there.
#>
param(
  [Parameter(Mandatory = $true)][string]$Link,
  [string]$From = "2026-11-01",
  [string]$To = (Get-Date).ToString("yyyy-MM-dd"),
  [string]$EbioUrl = "",
  [string]$UserName = "",
  [string]$Location = ""
)

$ErrorActionPreference = "Stop"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
$Inv = [Globalization.CultureInfo]::InvariantCulture

function Say([string]$text, [string]$color = "Gray") { Write-Host $text -ForegroundColor $color }
function Stop-With([string]$text) { Say ""; Say $text "Red"; exit 1 }

# -- The PeopleNexa link -----------------------------------------------------
$Link = $Link.Trim()
if ($Link -notmatch '^https://[^/\s]+/api/integrations/ebioserver/(webhook|backfill)/[A-Za-z0-9_-]{20,80}/?$') {
  Stop-With "That link doesn't look right. Copy the webhook link from PeopleNexa > Devices > your connection. It starts with https:// and has /api/integrations/ebioserver/webhook/ in it."
}
$BackfillUrl = ($Link.TrimEnd('/') -replace '/ebioserver/webhook/', '/ebioserver/backfill/')

try {
  $FromDate = [datetime]::ParseExact($From, "yyyy-MM-dd", $Inv)
  $ToDate = [datetime]::ParseExact($To, "yyyy-MM-dd", $Inv)
} catch { Stop-With "Give -From and -To as yyyy-MM-dd, for example -From 2026-11-01." }
if ($ToDate -gt (Get-Date).Date) { $ToDate = (Get-Date).Date }
if ($FromDate -gt $ToDate) { Stop-With "-From is after -To." }

# -- Find eBioServer's web service -------------------------------------------
function Test-Wsdl([string]$url) {
  try {
    $r = Invoke-WebRequest -Uri ($url + "?WSDL") -UseBasicParsing -TimeoutSec 8
    return ($r.Content -match "GetDeviceLogs")
  } catch { return $false }
}
if (-not $EbioUrl) {
  $candidates = @(
    "http://localhost/eBioserverNew/Webservice.asmx", "http://localhost/eBioServerNew/WebService.asmx",
    "http://localhost/eBioServer/Webservice.asmx", "http://localhost/Webservice.asmx",
    "http://localhost:8080/eBioserverNew/Webservice.asmx", "http://localhost:8080/Webservice.asmx",
    "http://localhost:85/eBioserverNew/Webservice.asmx", "http://localhost:85/Webservice.asmx",
    "http://localhost:81/eBioserverNew/Webservice.asmx", "http://localhost:81/Webservice.asmx",
    "http://localhost:90/eBioserverNew/Webservice.asmx", "http://localhost:8090/eBioserverNew/Webservice.asmx"
  )
  Say "Looking for eBioServer's web service on this PC..."
  foreach ($c in $candidates) { if (Test-Wsdl $c) { $EbioUrl = $c; break } }
  if (-not $EbioUrl) {
    Say "I couldn't find it by myself." "Yellow"
    $typed = Read-Host "Type the address you open eBioServer at in the browser (for example http://localhost:85/eBioserverNew)"
    $typed = $typed.Trim().TrimEnd('/')
    if ($typed -match '\.asmx$') { $EbioUrl = $typed } else { $EbioUrl = $typed + "/Webservice.asmx" }
    if (-not (Test-Wsdl $EbioUrl)) { Stop-With "No eBioServer web service at $EbioUrl. Check the address, or ask eSSL support to enable the eBioServer Web API (Webservice.asmx)." }
  }
} elseif (-not (Test-Wsdl $EbioUrl)) { Stop-With "No eBioServer web service at $EbioUrl." }
Say "Found eBioServer at $EbioUrl" "Green"

# -- eBioServer login (stays on this PC) -------------------------------------
if (-not $UserName) { $UserName = Read-Host "eBioServer user name" }
$sec = Read-Host "eBioServer password" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $Password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }

function Esc([string]$s) { return [Security.SecurityElement]::Escape($s) }

function Read-ErrorBody($err) {
  if ($err.ErrorDetails -and $err.ErrorDetails.Message) { $t = $err.ErrorDetails.Message }
  else {
    $t = $null
    $resp = $err.Exception.Response
    if ($resp -and ($resp -is [Net.WebResponse])) {
      try { $t = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd() } catch { }
    }
  }
  if ($t) {
    try { $j = $t | ConvertFrom-Json; if ($j.error) { return $j.error } } catch { }
    if ($t -match '<faultstring>(.*?)</faultstring>') { return $Matches[1] }
    if ($t.Length -gt 300) { $t = $t.Substring(0, 300) }
    return $t
  }
  return $err.Exception.Message
}

# One day of punches from eBioServer: the GetDeviceLogsResult text.
function Get-DayLogs([datetime]$day, [string]$fmt) {
  $logDate = $day.ToString($fmt, $Inv)
  $envelope = '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">' +
    '<soap:Body><GetDeviceLogs xmlns="http://tempuri.org/">' +
    "<UserName>$(Esc $UserName)</UserName><Password>$(Esc $Password)</Password><Location>$(Esc $Location)</Location><LogDate>$(Esc $logDate)</LogDate>" +
    '</GetDeviceLogs></soap:Body></soap:Envelope>'
  try {
    $r = Invoke-WebRequest -Uri $EbioUrl -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($envelope)) `
      -ContentType "text/xml; charset=utf-8" -Headers @{ SOAPAction = '"http://tempuri.org/GetDeviceLogs"' } -UseBasicParsing -TimeoutSec 300
  } catch { throw ("eBioServer refused the request: " + (Read-ErrorBody $_)) }
  [xml]$x = $r.Content
  $node = $x.GetElementsByTagName("GetDeviceLogsResult") | Select-Object -First 1
  if ($null -eq $node) { throw "eBioServer's answer had no GetDeviceLogsResult." }
  return [string]$node.InnerText
}

# "No records found" and the like: a day without punches.
function Test-EmptyAnswer([string]$s) { return ($s.Trim() -match '^(no (records?|data|logs?|punch(es)?|entries)( (are |is )?(found|available|exists?))?|records? not found|data not found|nothing found|empty)\W*$') }
function Looks-LikeError([string]$s) { if (Test-EmptyAnswer $s) { return $false }; return ($s.Trim() -match '^(error|invalid|fail|exception|unauthori[sz]ed|access denied|login failed|wrong|not exist)') }

# Send one day to PeopleNexa; returns its counts.
function Send-Day([datetime]$day, [string]$result, [bool]$dry) {
  $json = @{ date = $day.ToString("yyyy-MM-dd", $Inv); result = $result; dryRun = $dry } | ConvertTo-Json -Compress
  try {
    $r = Invoke-WebRequest -Uri $BackfillUrl -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($json)) `
      -ContentType "application/json; charset=utf-8" -UseBasicParsing -TimeoutSec 600
  } catch { throw ("PeopleNexa refused " + $day.ToString("yyyy-MM-dd", $Inv) + ": " + (Read-ErrorBody $_)) }
  $content = $r.Content
  if ($content -is [byte[]]) { $content = [Text.Encoding]::UTF8.GetString($content) }
  return ($content | ConvertFrom-Json)
}

# -- Test on a recent day: pick the date format this eBioServer understands --
$formats = @("yyyy-MM-dd", "dd-MM-yyyy", "dd/MM/yyyy", "MM/dd/yyyy", "yyyy/MM/dd")
$chosen = $null; $test = $null; $testDay = $null; $testResult = $null
Say ""
Say "Reading a recent day from eBioServer as a test..."
for ($back = 0; $back -lt 7 -and -not $chosen; $back++) {
  $d = $ToDate.AddDays(-$back)
  if ($d -lt $FromDate) { break }
  foreach ($fmt in $formats) {
    try { $res = Get-DayLogs $d $fmt } catch { Stop-With $_.Exception.Message }
    if (Looks-LikeError $res) { Stop-With ("eBioServer said: " + $res.Trim() + "  Check the user name and password.") }
    if (-not $res.Trim() -or (Test-EmptyAnswer $res)) { continue }
    try { $dry = Send-Day $d $res $true } catch { Stop-With $_.Exception.Message }
    if ($dry.readable -gt 0 -and $dry.onAskedDay -ge [math]::Ceiling($dry.readable * 0.9)) {
      $chosen = $fmt; $test = $dry; $testDay = $d; $testResult = $res; break
    }
  }
}
if (-not $chosen) {
  Stop-With "eBioServer returned no punches PeopleNexa could read for the last 7 days of the range. Send the files in .\ebio-backfill\ to your PeopleNexa contact, or check that the devices have downloaded their logs."
}

$folder = Join-Path $PSScriptRoot "ebio-backfill"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
Set-Content -Path (Join-Path $folder ($testDay.ToString("yyyy-MM-dd", $Inv) + ".txt")) -Value $testResult -Encoding UTF8

Say ""
Say ("Test day " + $testDay.ToString("dd MMM yyyy", $Inv) + " (eBioServer date format " + $chosen + "):") "Cyan"
Say ("  Punches eBioServer has:      " + $test.records)
Say ("  New for PeopleNexa:          " + $test.added)
Say ("  Already in PeopleNexa:       " + $test.alreadyThere)
Say ("  Couldn't be read:            " + $test.unreadable)
if ($test.unmapped -gt 0) {
  Say ("  Machine codes not on any employee yet: " + ($test.unmappedCodes -join ", ")) "Yellow"
  Say "    (Those punches are still stored. Add the Machine ID on the employee, then run this again to work those days out.)" "Yellow"
}
Say ""
Say "First punches as PeopleNexa reads them:"
foreach ($s in $test.samples) {
  $who = if ($s.employee) { $s.employee } else { "no employee yet" }
  Say ("  " + $s.time + "  machine code " + $s.machineCode + " (" + $who + ")  " + $s.device + " " + $s.direction)
  Say ("     from: " + $s.record) "DarkGray"
}
Say ""
$days = [int](($ToDate - $FromDate).TotalDays) + 1
$answer = Read-Host ("Copy every day from " + $FromDate.ToString("dd MMM yyyy", $Inv) + " to " + $ToDate.ToString("dd MMM yyyy", $Inv) + " (" + $days + " days) into PeopleNexa? Type Y to go ahead")
if ($answer.Trim().ToUpper() -ne "Y") { Say "Stopped. Nothing was saved."; exit 0 }

# -- Every day --------------------------------------------------------------
$tot = @{ records = 0; added = 0; already = 0; unreadable = 0; unmapped = 0; locked = 0; failed = 0 }
$missing = @{}
for ($d = $FromDate; $d -le $ToDate; $d = $d.AddDays(1)) {
  $label = $d.ToString("ddd dd MMM yyyy", $Inv)
  $res = $null
  for ($try = 1; $try -le 2 -and $null -eq $res; $try++) {
    try { $res = Get-DayLogs $d $chosen } catch { if ($try -eq 2) { Say ("  " + $label + ": couldn't read from eBioServer: " + $_.Exception.Message) "Red" } else { Start-Sleep -Seconds 5 } }
  }
  if ($null -eq $res) { $tot.failed++; continue }
  if (Looks-LikeError $res) { Say ("  " + $label + ": eBioServer said: " + $res.Trim()) "Red"; $tot.failed++; continue }
  Set-Content -Path (Join-Path $folder ($d.ToString("yyyy-MM-dd", $Inv) + ".txt")) -Value $res -Encoding UTF8
  $out = $null
  for ($try = 1; $try -le 2 -and $null -eq $out; $try++) {
    try { $out = Send-Day $d $res $false } catch { if ($try -eq 2) { Say ("  " + $label + ": " + $_.Exception.Message) "Red" } else { Start-Sleep -Seconds 5 } }
  }
  if ($null -eq $out) { $tot.failed++; continue }
  $tot.records += $out.records; $tot.added += $out.added; $tot.already += $out.alreadyThere
  $tot.unreadable += $out.unreadable; $tot.unmapped += $out.unmapped; $tot.locked += $out.lockedMonth
  foreach ($c in $out.unmappedCodes) { $missing[$c] = $true }
  $line = "  {0}: {1} punches, {2} new, {3} already there" -f $label, $out.records, $out.added, $out.alreadyThere
  if ($out.unreadable -gt 0) { $line += (", " + $out.unreadable + " couldn't be read") }
  if ($out.lockedMonth -gt 0) { $line += (", " + $out.lockedMonth + " in a locked month") }
  Say $line
}

Say ""
Say "Done." "Green"
Say ("  Punches read from eBioServer: " + $tot.records)
Say ("  New in PeopleNexa:            " + $tot.added)
Say ("  Already there:                " + $tot.already)
if ($tot.unreadable -gt 0) { Say ("  Couldn't be read:             " + $tot.unreadable + " (see the files in " + $folder + ")") "Yellow" }
if ($tot.locked -gt 0) { Say ("  In months locked for payroll: " + $tot.locked + " (stored, but those days don't change unless you reopen the month)") "Yellow" }
if ($missing.Count -gt 0) { Say ("  Machine codes not on any employee: " + (($missing.Keys | Sort-Object) -join ", ")) "Yellow" }
if ($tot.failed -gt 0) { Say ("  Days that failed: " + $tot.failed + ". Run the script again; it skips what is already there.") "Red" }
Say ""
Say "PeopleNexa now works out attendance for these days in the background. Devices > Sync now does it straight away."
