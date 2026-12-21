// Pure helpers for the visual day timeline (timesheet-day.tsx). No imports, so
// they can be unit-tested without the app.

/** Minutes per row on the timeline. */
export const STEP = 15;

/** "08:49" → 529 */
export function hhmmToMinutes(v: string | null): number | null {
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 529 → "8:49 am" */
export function clockLabel(min: number) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** Shift as minutes in this day; a night shift is cut at midnight here. */
export function shiftMinutes(shift: { start: string; end: string }) {
  const start = hhmmToMinutes(shift.start) ?? 9 * 60;
  let end = hhmmToMinutes(shift.end) ?? 18 * 60;
  if (end <= start) end = 1440;
  return { start, end };
}

/** Parts of the shift with no block yet, at least 15 minutes long. */
export function shiftGaps(shift: { start: number; end: number }, blocks: { startMinute: number | null; minutes: number }[]) {
  const timed = blocks.filter((b) => b.startMinute !== null).sort((a, b) => a.startMinute! - b.startMinute!);
  const gaps: { start: number; end: number }[] = [];
  let cur = shift.start;
  for (const b of timed) {
    const bs = b.startMinute!;
    const be = bs + b.minutes;
    if (be <= cur) continue;
    if (bs >= shift.end) break;
    if (bs - cur >= STEP) gaps.push({ start: cur, end: Math.min(bs, shift.end) });
    cur = Math.max(cur, be);
  }
  if (shift.end - cur >= STEP) gaps.push({ start: cur, end: shift.end });
  return gaps;
}

/** Hours shown on the timeline: the shift with an hour either side, widened to fit the punches and the blocks. */
export function visibleWindow(day: { firstIn: string | null; lastOut: string | null }, entries: { startMinute: number | null; minutes: number }[], shift: { start: number; end: number } = { start: 9 * 60, end: 18 * 60 }) {
  let from = Math.floor((shift.start - 60) / 60) * 60;
  let to = Math.ceil((shift.end + 60) / 60) * 60;
  const pin = hhmmToMinutes(day.firstIn);
  const pout = hhmmToMinutes(day.lastOut);
  if (pin !== null) from = Math.min(from, Math.floor(pin / 60) * 60);
  if (pout !== null) to = Math.max(to, Math.ceil(pout / 60) * 60);
  for (const e of entries) {
    if (e.startMinute === null) continue;
    from = Math.min(from, Math.floor(e.startMinute / 60) * 60);
    to = Math.max(to, Math.ceil((e.startMinute + e.minutes) / 60) * 60);
  }
  return { from: Math.max(0, from), to: Math.min(1440, to) };
}

/** First free 15-minute start at or after `from` that fits `len` minutes between the timed blocks. */
export function firstFreeStart(blocks: { startMinute: number | null; minutes: number }[], len: number, from: number) {
  const timed = blocks.filter((b) => b.startMinute !== null).sort((a, b) => a.startMinute! - b.startMinute!);
  let s = Math.ceil(from / STEP) * STEP;
  for (const b of timed) {
    if (s + len <= b.startMinute!) return s;
    s = Math.max(s, Math.ceil((b.startMinute! + b.minutes) / STEP) * STEP);
  }
  return s + len <= 1440 ? s : null;
}

