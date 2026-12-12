// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Money and rounding helpers.
 *
 * The engine works in rupees as JS numbers, but every rounding step is done on
 * the shortest decimal representation of the number (the same digits that
 * `String(x)` prints), so 0.5-paise ties round the way a decimal calculator
 * would, not the way binary floating point happens to land. This matches the
 * reference calculator (payroll-reference/calc.py), which rounds with
 * `Decimal(str(x))`.
 */

function decimalString(x: number): string {
  if (!Number.isFinite(x)) throw new RangeError(`Not a finite amount: ${x}`);
  const s = String(x);
  if (!/e/i.test(s)) return s;
  // Exponent form only appears for |x| < 1e-6 or >= 1e21.
  return Math.abs(x) < 1 ? x.toFixed(20) : BigInt(Math.round(x)).toString();
}

type Mode = 'HALF_UP' | 'CEILING' | 'FLOOR' | 'DOWN';

function quantize(x: number, places: number, mode: Mode): number {
  const s = decimalString(x);
  const neg = s.startsWith('-');
  const abs = neg ? s.slice(1) : s;
  const [intPart, fracPart = ''] = abs.split('.');
  if (fracPart.length <= places) return x === 0 ? 0 : x;
  const keep = fracPart.slice(0, places);
  const rest = fracPart.slice(places);
  const restNonZero = /[1-9]/.test(rest);
  let digits = BigInt(intPart + keep);
  let bump = false;
  switch (mode) {
    case 'HALF_UP':
      bump = rest.charCodeAt(0) - 48 >= 5;
      break;
    case 'CEILING':
      bump = !neg && restNonZero;
      break;
    case 'FLOOR':
      bump = neg && restNonZero;
      break;
    case 'DOWN':
      bump = false;
      break;
  }
  if (bump) digits += BigInt(1);
  let out = digits.toString();
  if (places > 0) {
    out = out.padStart(places + 1, '0');
    out = `${out.slice(0, -places)}.${out.slice(-places)}`;
  }
  const n = Number(out);
  return neg && n !== 0 ? -n : n;
}

/** Round half up (ties away from zero), default to whole rupees. */
export function roundHalfUp(x: number, places = 0): number {
  return quantize(x, places, 'HALF_UP');
}

/** Round up to the next whole rupee (towards +infinity). Used for ESI shares. */
export function ceilRupee(x: number): number {
  return quantize(x, 0, 'CEILING');
}

/** Drop paise (towards zero). */
export function truncRupee(x: number): number {
  return quantize(x, 0, 'DOWN');
}

/**
 * Income-tax Act 2025 s.516: round to the nearest multiple of ten rupees; a
 * remainder of five or more goes up. Paise are ignored first.
 */
export function roundToTen(x: number): number {
  const r = truncRupee(x);
  return Math.floor((r + 5) / 10) * 10;
}

/** Round to the next multiple of `step` (used for optional net-pay rounding). */
export function roundUpTo(x: number, step: number): number {
  return Math.ceil(roundHalfUp(x, 2) / step) * step;
}

export function sum(values: Iterable<number>): number {
  let t = 0;
  for (const v of values) t += v;
  return t;
}

export function sumRecord(rec: Record<string, number> | undefined): number {
  return rec ? sum(Object.values(rec)) : 0;
}

/** Clamp to zero and below `max`. */
export function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}
