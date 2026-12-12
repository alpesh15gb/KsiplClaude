// Pure helpers for punch locations and IST wall-clock times. No DB or Next.js
// imports, so the mobile app, the attendance engine and tests can reuse them.

export type Fence = { id: string; name: string; lat: number; lng: number; radiusM: number };

export type FenceResult = {
  inside: boolean;
  /** Nearest fence (by distance to its edge), null when there are no fences. */
  fence: Fence | null;
  /** Metres from the nearest fence's centre. */
  distanceM: number | null;
  /** Metres outside the nearest fence's edge (0 when inside). */
  outsideByM: number | null;
};

/** Up to this much reported GPS error is forgiven at the fence edge (attendance-integration Part B 1.6). */
export const GPS_TOLERANCE_M = 50;

/** Great-circle distance in metres (haversine, mean Earth radius). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Inside any fence? The nearest fence edge decides; no fences = outside. */
export function checkFences(lat: number, lng: number, accuracyM: number | null | undefined, fences: Fence[]): FenceResult {
  if (!fences.length) return { inside: false, fence: null, distanceM: null, outsideByM: null };
  const tolerance = Math.min(Math.max(accuracyM ?? 0, 0), GPS_TOLERANCE_M);
  const ranked = fences
    .map((f) => ({ f, d: distanceM(lat, lng, f.lat, f.lng) }))
    .sort((a, b) => a.d - a.f.radiusM - (b.d - b.f.radiusM));
  const best = ranked[0];
  const inside = ranked.some((x) => x.d <= x.f.radiusM + tolerance);
  const hit = inside ? ranked.find((x) => x.d <= x.f.radiusM + tolerance)! : best;
  return { inside, fence: hit.f, distanceM: Math.round(hit.d), outsideByM: inside ? 0 : Math.max(0, Math.round(hit.d - hit.f.radiusM)) };
}

/** "340 m" / "4.2 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** IST wall clock as a Date whose UTC fields hold the IST time (for `@db.Timestamp` columns such as RawPunch.punchLocal). */
export function istWallClock(at: Date): Date {
  return new Date(at.getTime() + IST_OFFSET_MS);
}

/** IST calendar date (YYYY-MM-DD) of an instant. */
export function istDate(at: Date = new Date()): string {
  return istWallClock(at).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD string as a `@db.Date` value. */
export function dateOnly(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** "10 Dec 2026, 9:42 AM" from a wall-clock Date (UTC fields = local time). */
export function formatWallClock(local: Date): string {
  const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const h = local.getUTCHours();
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  return `${local.getUTCDate()} ${M[local.getUTCMonth()]} ${local.getUTCFullYear()}, ${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"}`;
}

/** "9:42 AM" for an instant, in IST. */
export function formatIstTime(at: Date): string {
  const l = istWallClock(at);
  const h = l.getUTCHours();
  return `${h % 12 || 12}:${String(l.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "10 Dec 2026, 9:42 AM" for an instant, in IST. */
export function formatIstDateTime(at: Date | null | undefined): string {
  if (!at) return "—";
  return formatWallClock(istWallClock(at));
}
