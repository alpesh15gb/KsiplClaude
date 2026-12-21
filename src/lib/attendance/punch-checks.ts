// Checks on a phone punch that a mock-location flag alone can't catch, mostly for punches saved
// on the phone at a site with no network and sent later:
//  - CLOCK_CHANGED: the phone sends its time since boot at the tap and at the send. Time since boot
//    can't be changed by the person, so the server knows how long ago the tap really was. When the
//    phone clock disagrees with that by more than 5 minutes, the punch is recorded at the real time.
//  - IMPOSSIBLE_TRAVEL: this punch and their nearest other phone punch (within 6 hours) are further
//    apart than anyone could travel in the time between them.
//  - SAME_SPOT: exactly the same coordinates, to the sixth decimal, as a punch on another day. Real
//    GPS always moves a little; location-faking apps repeat the same point.
//  - ZERO_ACCURACY: the phone reported 0 m accuracy, which real GPS never does.
import "server-only";
import { prisma } from "@/lib/db";
import { distanceM, formatDistance } from "./geo";
export { PUNCH_FLAG_TEXT } from "./punch-flags";

export const SUSPECT_FLAGS = ["CLOCK_CHANGED", "IMPOSSIBLE_TRAVEL", "SAME_SPOT", "ZERO_ACCURACY"] as const;
export type SuspectFlag = (typeof SUSPECT_FLAGS)[number];


const CLOCK_LIMIT_MS = 5 * 60_000;
const TRAVEL_WINDOW_MS = 6 * 3600_000;
const MAX_KMH = 120;
const MIN_JUMP_M = 5_000;
const SAME_SPOT_DAYS = 30;

export type ClockProof = { elapsedAtTapMs?: number; elapsedAtSendMs?: number };

/**
 * The real tap time from the phone's time since boot, or null when the phone didn't send both
 * readings. `bad` when the readings are impossible (send before tap), which also means the clock
 * can't be trusted.
 */
export function realTapTime(receivedAt: Date, p: ClockProof): { at: Date | null; bad: boolean } {
  if (p.elapsedAtTapMs == null || p.elapsedAtSendMs == null) return { at: null, bad: false };
  const since = p.elapsedAtSendMs - p.elapsedAtTapMs;
  if (since < 0) return { at: null, bad: true };
  return { at: new Date(receivedAt.getTime() - since), bad: false };
}

export function clockCheck(clientAt: Date, receivedAt: Date, p: ClockProof): { flag: boolean; realAt: Date | null; offByMs: number } {
  const r = realTapTime(receivedAt, p);
  if (r.bad) return { flag: true, realAt: null, offByMs: 0 };
  if (!r.at) return { flag: false, realAt: null, offByMs: 0 };
  const off = clientAt.getTime() - r.at.getTime();
  return { flag: Math.abs(off) > CLOCK_LIMIT_MS, realAt: r.at, offByMs: off };
}

export type NearPunch = { at: Date; lat: number; lng: number };

/** Speed needed between two punches, and whether it's more than anyone could travel. */
export function travelCheck(at: Date, lat: number, lng: number, other: NearPunch | null): { flag: boolean; km: number; kmh: number } {
  if (!other) return { flag: false, km: 0, kmh: 0 };
  const m = distanceM(lat, lng, other.lat, other.lng);
  const hours = Math.max(Math.abs(at.getTime() - other.at.getTime()) / 3600_000, 1 / 60);
  const kmh = m / 1000 / hours;
  return { flag: m > MIN_JUMP_M && kmh > MAX_KMH, km: m / 1000, kmh };
}

const six = (n: number) => Math.round(n * 1e6);

export type SuspectResult = { flags: SuspectFlag[]; reasons: string[]; realAt: Date | null; offByMs: number };

/** Runs every check for one new punch by this person. */
export async function suspectChecks(
  tenantId: string,
  employeeId: string,
  p: { clientAt: Date; receivedAt: Date; lat: number; lng: number; accuracyM: number; proof: ClockProof; istDay: string },
): Promise<SuspectResult> {
  const flags: SuspectFlag[] = [];
  const reasons: string[] = [];
  const clock = clockCheck(p.clientAt, p.receivedAt, p.proof);
  if (clock.flag) {
    flags.push("CLOCK_CHANGED");
    const mins = Math.round(Math.abs(clock.offByMs) / 60_000);
    reasons.push(clock.realAt ? `The phone clock was ${mins} minutes ${clock.offByMs > 0 ? "ahead" : "behind"}, so the punch is recorded at the real time.` : "The phone's time readings don't add up, so its clock can't be trusted.");
  }
  const at = clock.realAt ?? p.clientAt;
  const around = await prisma.rawPunch.findMany({
    where: { tenantId, employeeId, source: "MOBILE", punchUtc: { gte: new Date(at.getTime() - SAME_SPOT_DAYS * 86400_000), lte: new Date(at.getTime() + TRAVEL_WINDOW_MS) } },
    select: { punchUtc: true, gpsLat: true, gpsLng: true },
    orderBy: { punchUtc: "desc" },
    take: 400,
  });
  const others = around.filter((a) => a.gpsLat != null && a.gpsLng != null).map((a) => ({ at: a.punchUtc, lat: Number(a.gpsLat), lng: Number(a.gpsLng) }));
  const near = others
    .filter((o) => Math.abs(o.at.getTime() - at.getTime()) <= TRAVEL_WINDOW_MS)
    .sort((a, b) => Math.abs(a.at.getTime() - at.getTime()) - Math.abs(b.at.getTime() - at.getTime()))[0] ?? null;
  const t = travelCheck(at, p.lat, p.lng, near);
  if (t.flag) {
    flags.push("IMPOSSIBLE_TRAVEL");
    reasons.push(`${formatDistance(t.km * 1000)} from their other punch, which would need ${Math.round(t.kmh)} km/h.`);
  }
  const dayOf = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (others.some((o) => six(o.lat) === six(p.lat) && six(o.lng) === six(p.lng) && dayOf(o.at) !== p.istDay)) {
    flags.push("SAME_SPOT");
    reasons.push("The location is exactly the same, to the last digit, as a punch on another day.");
  }
  if (p.accuracyM === 0) {
    flags.push("ZERO_ACCURACY");
    reasons.push("The phone said its GPS was accurate to 0 m.");
  }
  return { flags, reasons, realAt: clock.realAt && clock.flag ? clock.realAt : null, offByMs: clock.offByMs };
}
