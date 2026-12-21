// Back-fill of older punches straight from eBioServer (attendance-integration.md Part B 2f, BACKFILL run kind).
// eBioServer's webhook only pushes new logs and can't resend old ones, so a small PowerShell script on the office
// PC (deploy/office/ebioserver-backfill.ps1) asks eBioServer's own web API for one day at a time (GetDeviceLogs,
// over the office network) and posts that day's result string here. The punches then go through the same
// insert path as the live webhook (ingestPunches): the dedupe key is tenant + machine code + LogDate, so a punch
// that also arrives live is stored once, locked payroll months are respected, and the days are worked out again.
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  classifyResult, dedupeKey, ingestPunches, parseLocal, addDays,
  type BiometricIntegrationRow, type IngestInput,
} from "@/lib/attendance/engine-pkg/index.js";
import { createIntakeStore } from "@/lib/services/attendance/intake-store";
import { engineNotify } from "@/lib/services/attendance/alerts";
import { RECOMPUTE_DEBOUNCE_MS } from "@/lib/attendance/recompute";

type Db = PrismaClient | Prisma.TransactionClient;

/** Oldest day the import accepts (devices before this are surely wrong-clocked). */
export const BACKFILL_MIN_DATE = "2015-01-01";
/** Rows per insert transaction, so a busy day stays well inside the 30 s transaction limit. */
const CHUNK = 1000;

export interface BackfillBad {
  record: string;
  reason: string;
}
export interface ParsedBackfill {
  rows: IngestInput[];
  bad: BackfillBad[];
  /** Rows whose time had no seconds (HH:mm). */
  minuteOnly: number;
}

const DIRECTION = /^(IN|OUT|IN\s*\/\s*OUT|INOUT|ALTINOUT|BOTH|NONE|DEVICE|SYSTEM|ENTRY|EXIT)$/i;

/** "9:05:12 PM" -> "21:05:12" inside a date-time text; anything else unchanged. */
function to24h(s: string): string {
  return s.replace(/(\d{1,2})(:\d{2}(?::\d{2})?)\s*([AaPp])\.?[Mm]\.?/, (_, h: string, rest: string, ap: string) => {
    let hh = Number(h) % 12;
    if (ap.toLowerCase() === "p") hh += 12;
    return `${String(hh).padStart(2, "0")}${rest}`;
  });
}

/**
 * A date-time read from one field (or a date field and a time field next to each other). Day-first dates are
 * read as Indian servers write them; when the asked-for date only matches with day and month swapped
 * (a US-format server: 11/1/2026), the swapped reading wins.
 */
export function readDateTime(text: string, askedDate: string): string | null {
  // Dotted dates (01.11.2026) read like dashed ones.
  const t = to24h(text.trim().replace(/\s+/g, " ")).replace(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?=[ T])/, "$1-$2-$3");
  if (!/\d{1,2}:\d{2}/.test(t)) return null;
  const near = (v: string | null) => !!v && Math.abs(Date.parse(v.slice(0, 10)) - Date.parse(askedDate)) <= 86_400_000;
  const direct = parseLocal(t);
  if (near(direct)) return direct;
  const m = t.match(/^(\d{1,2})([-/])(\d{1,2})\2(\d{4})([ T].*)$/);
  if (m) {
    const swapped = parseLocal(`${m[3]}-${m[1]}-${m[4]}${m[5]}`);
    if (near(swapped)) return swapped;
  }
  return direct;
}

/**
 * Reads a GetDeviceLogs result for one day. Documented layout: records split by `;`, fields by `,`:
 * LogDate, EmployeeCode, DeviceName, DeviceLocationName, Direction (GetDeviceLogsByLogId puts the log id first).
 * The layout isn't shown in the vendor manual, so this finds the date-time field wherever it is, takes the
 * machine code next to it, and keeps every record it can't read in `bad` (never thrown).
 */
export function parseBackfillResult(result: string, askedDate: string): ParsedBackfill {
  const out: ParsedBackfill = { rows: [], bad: [], minuteOnly: 0 };
  const records = result.split(/;|\r?\n/).map((r) => r.trim()).filter(Boolean);
  for (const rec of records) {
    const f = rec.split(",").map((x) => x.trim());
    let at = -1;
    let span = 1;
    let logDate: string | null = null;
    for (let i = 0; i < f.length && at < 0; i++) {
      const one = readDateTime(f[i], askedDate);
      if (one && /\d{1,2}:\d{2}/.test(f[i])) {
        at = i;
        logDate = one;
        break;
      }
      if (i + 1 < f.length && /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(f[i]) && /^\d{1,2}:\d{2}/.test(f[i + 1])) {
        const two = readDateTime(`${f[i]} ${f[i + 1]}`, askedDate);
        if (two) {
          at = i;
          span = 2;
          logDate = two;
        }
      }
    }
    if (at < 0 || !logDate) {
      out.bad.push({ record: rec.slice(0, 200), reason: "no date and time in this record" });
      continue;
    }
    const timeText = f.slice(at, at + span).join(" ");
    const hasSeconds = /\d{1,2}:\d{2}:\d{2}/.test(timeText);
    // Machine code: the field after the date-time; when the date-time is second and the first field isn't a
    // log id, the first field is the code.
    let code: string | undefined;
    let logId: bigint | undefined;
    let tailFrom = at + span + 1;
    if (at === 0) code = f[span];
    else if (at === 1) {
      if (f.length >= 3 && /^\d{6,}$/.test(f[0]) && f[2] && !readDateTime(f[2], askedDate)) {
        logId = BigInt(f[0]);
        code = f[2];
      } else {
        code = f[0];
        tailFrom = at + span;
      }
    } else {
      code = f[at + span];
    }
    if (!code) {
      out.bad.push({ record: rec.slice(0, 200), reason: "no machine code next to the date and time" });
      continue;
    }
    const tail = f.slice(tailFrom);
    let deviceName: string | undefined;
    let locationName: string | undefined;
    let direction: string | undefined;
    if (tail.length >= 3) {
      deviceName = tail.slice(0, -2).join(", ");
      locationName = tail[tail.length - 2] || undefined;
      direction = tail[tail.length - 1]?.toUpperCase() || undefined;
    } else {
      const rest = [...tail];
      if (rest.length && DIRECTION.test(rest[rest.length - 1])) direction = rest.pop()!.toUpperCase();
      deviceName = rest[0] || undefined;
      locationName = rest[1] || undefined;
    }
    if (!hasSeconds) out.minuteOnly++;
    const row: IngestInput = { employeeCode: code, logDate, raw: { record: rec.slice(0, 500), source: "backfill", minuteOnly: !hasSeconds } };
    if (deviceName) row.deviceName = deviceName;
    if (locationName) row.locationName = locationName;
    if (direction) row.direction = direction;
    if (logId !== undefined) row.ebioLogId = logId;
    out.rows.push(row);
  }
  return out;
}

export interface BackfillSample {
  machineCode: string;
  time: string;
  device: string | null;
  direction: string | null;
  employee: string | null;
  record: string;
}
export interface BackfillDayResult {
  date: string;
  dryRun: boolean;
  /** Records in eBioServer's answer. */
  records: number;
  /** Records read as punches. */
  readable: number;
  /** Readable punches dated on the asked day (a wrong LogDate format brings another day's punches). */
  onAskedDay: number;
  /** New punches stored (dry run: would be stored). */
  added: number;
  /** Already in the app (sent live, or by an earlier run). */
  alreadyThere: number;
  /** Punches whose machine code isn't on any employee for that date (stored, shown on the Devices screen). */
  unmapped: number;
  unmappedCodes: string[];
  /** Punches that fall in a month locked for payroll (stored, the days don't change). */
  lockedMonth: number;
  /** Employee-days queued to be worked out again. */
  daysQueued: number;
  unreadable: number;
  unreadableSamples: BackfillBad[];
  samples: BackfillSample[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Minute-only rows (HH:mm) would hash differently from the same punch sent live with seconds: drop those
 *  that already have a punch in that minute. */
async function dropMinuteDuplicates(db: Db, tenantId: string, rows: IngestInput[]): Promise<{ rows: IngestInput[]; dropped: number }> {
  const minute = rows.filter((r) => (r.raw as { minuteOnly?: boolean })?.minuteOnly);
  if (!minute.length) return { rows, dropped: 0 };
  const codes = [...new Set(minute.map((r) => r.employeeCode!))];
  const times = minute.map((r) => r.logDate).sort();
  const existing = await db.rawPunch.findMany({
    where: {
      tenantId, ebioCode: { in: codes },
      punchLocal: { gte: new Date(`${times[0].replace(" ", "T")}Z`), lt: new Date(new Date(`${times[times.length - 1].replace(" ", "T")}Z`).getTime() + 60_000) },
    },
    select: { ebioCode: true, punchLocal: true },
  });
  const seen = new Set(existing.map((e) => `${e.ebioCode}|${e.punchLocal.toISOString().slice(0, 16)}`));
  const kept = rows.filter((r) => !(r.raw as { minuteOnly?: boolean })?.minuteOnly || !seen.has(`${r.employeeCode}|${r.logDate.slice(0, 16).replace(" ", "T")}`));
  return { rows: kept, dropped: rows.length - kept.length };
}

/** Employees on the books on `date` (joined by then, not left before it). */
async function employeesOn(db: Db, tenantId: string, date: string) {
  const d = dbDate(date);
  return db.employee.findMany({
    where: {
      tenantId, status: { in: ["ACTIVE", "ON_NOTICE", "EXITED"] },
      OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: d } }],
      AND: [{ OR: [{ dateOfExit: null }, { dateOfExit: { gte: d } }] }],
    },
    select: { id: true },
  });
}

/**
 * Queue every employee on the books for `date` (absent days need working out too, not only days with punches).
 * Locked days are left to the compute worker, which skips them.
 */
async function queueWholeDay(db: Db, tenantId: string, date: string): Promise<number> {
  const emps = await employeesOn(db, tenantId, date);
  if (!emps.length) return 0;
  const attendanceDate = dbDate(date);
  const notBefore = new Date(Date.now() + RECOMPUTE_DEBOUNCE_MS);
  await db.attendanceRecomputeJob.createMany({
    data: emps.map((e) => ({ tenantId, employeeId: e.id, attendanceDate, reason: "BACKFILL", notBefore })),
    skipDuplicates: true,
  });
  return emps.length;
}

/**
 * One day of eBioServer punches. Dry run reads and counts without writing anything; otherwise stores the new
 * punches, writes one BACKFILL row in the sync log and queues the day for every employee.
 */
export async function importEbioDay(
  integ: BiometricIntegrationRow,
  input: { date: string; result: string; dryRun: boolean },
  meta: { remoteIp: string | null; now?: Date },
  db: PrismaClient = prisma,
): Promise<BackfillDayResult> {
  const T = integ.tenantId;
  const { date, dryRun } = input;
  const parsed = parseBackfillResult(EMPTY_ANSWER.test(input.result) ? "" : input.result, date);
  const res: BackfillDayResult = {
    date, dryRun, records: parsed.rows.length + parsed.bad.length, readable: parsed.rows.length,
    onAskedDay: parsed.rows.filter((r) => r.logDate.slice(0, 10) === date).length, added: 0, alreadyThere: 0,
    unmapped: 0, unmappedCodes: [], lockedMonth: 0, daysQueued: 0, unreadable: parsed.bad.length,
    unreadableSamples: parsed.bad.slice(0, 3), samples: [],
  };

  const { rows, dropped } = await dropMinuteDuplicates(db, T, parsed.rows);
  // Who each code belongs to on its date (same rule as intake).
  const codes = [...new Set(rows.map((r) => r.employeeCode!))];
  const ids = codes.length
    ? await db.employeeBiometricIdentity.findMany({ where: { tenantId: T, ebioCode: { in: codes } }, select: { ebioCode: true, validFrom: true, validTo: true, employee: { select: { fullName: true } } } })
    : [];
  const owner = (code: string, day: string) =>
    ids.find((i) => i.ebioCode === code && ymd(i.validFrom) <= day && (!i.validTo || ymd(i.validTo) >= day))?.employee.fullName ?? null;
  const unmappedCodes = new Set<string>();
  for (const r of rows) if (!owner(r.employeeCode!, r.logDate.slice(0, 10))) unmappedCodes.add(r.employeeCode!);
  res.unmappedCodes = [...unmappedCodes].slice(0, 20);
  res.samples = rows.slice(0, 3).map((r) => ({
    machineCode: r.employeeCode!, time: r.logDate, device: r.deviceName ?? null, direction: r.direction ?? null,
    employee: owner(r.employeeCode!, r.logDate.slice(0, 10)), record: String((r.raw as { record?: string }).record ?? ""),
  }));

  if (dryRun) {
    const keys = [...new Set(rows.map((r) => dedupeKey(T, r.employeeCode!, r.logDate)))];
    const stored = keys.length ? await db.rawPunch.count({ where: { tenantId: T, dedupeKey: { in: keys } } }) : 0;
    res.alreadyThere = stored + dropped + (rows.length - keys.length);
    res.added = keys.length - stored;
    res.unmapped = rows.filter((r) => !owner(r.employeeCode!, r.logDate.slice(0, 10))).length;
    return res;
  }

  const run = await db.syncRunLog.create({
    data: { tenantId: T, integrationId: integ.id, kind: "BACKFILL", params: { date, source: "eBioServer GetDeviceLogs (office script)", remoteIp: meta.remoteIp } },
  });
  try {
    const store = createIntakeStore(db);
    store.state.integrationId = integ.id;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const part = rows.slice(i, i + CHUNK);
      const r = await ingestPunches(store, { tenantId: T, integration: integ, source: "API_DAILY", deliveryId: null, now: meta.now, notifyHr: engineNotify }, part);
      res.added += r.inserted;
      res.alreadyThere += r.duplicates;
      res.unmapped += r.insertedRows.filter((x) => !x.employeeId).length;
      res.lockedMonth += r.insertedRows.filter((x) => x.flags.includes("LOCKED_PERIOD")).length;
    }
    res.alreadyThere += dropped;
    // A 05:50 punch may close the night before's shift, so the day before is worked out too.
    res.daysQueued = await queueWholeDay(db, T, date);
    if (res.added) await queueWholeDay(db, T, addDays(date, -1));
    const stats = { records: res.records, added: res.added, alreadyThere: res.alreadyThere, unmapped: res.unmapped, lockedMonth: res.lockedMonth, unreadable: res.unreadable, daysQueued: res.daysQueued };
    await db.syncRunLog.update({ where: { id: run.id }, data: { finishedAt: new Date(), outcome: res.unreadable ? "PARTIAL" : "OK", stats, error: res.unreadable ? `${res.unreadable} records couldn't be read, e.g. ${parsed.bad[0].record.slice(0, 120)}` : null } });
    return res;
  } catch (e) {
    await db.syncRunLog.update({ where: { id: run.id }, data: { finishedAt: new Date(), outcome: "FAILED", error: e instanceof Error ? e.message.slice(0, 300) : "Failed" } }).catch(() => undefined);
    throw e;
  }
}

/** "No records found" and the like: a day without punches, not an error. */
export const EMPTY_ANSWER = /^\s*(no (records?|data|logs?|punch(es)?|entries)( (are |is )?(found|available|exists?))?|records? not found|data not found|nothing found|empty)\W*$/i;

/** eBioServer's answer may be an error text instead of data ("Invalid UserName or Password"). */
export function resultError(result: string): string | null {
  if (EMPTY_ANSWER.test(result)) return null;
  const c = classifyResult(result, "data");
  return c.ok ? null : c.message;
}

