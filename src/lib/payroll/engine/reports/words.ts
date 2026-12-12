// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Amounts in words, Indian numbering (thousand, lakh, crore).
 *
 * 17887      -> "Rupees Seventeen Thousand Eight Hundred Eighty-Seven Only"
 * 1234567.5  -> "Rupees Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven and Fifty Paise Only"
 * Amounts of a hundred crore or more repeat the scale ("One Hundred Crore", "One Lakh Crore").
 */
import { roundHalfUp } from '../money';

const ONES = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]}-${ONES[o]}` : TENS[t];
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (rest) parts.push(belowHundred(rest));
  return parts.join(' ');
}

/** Words for a non-negative whole number in Indian numbering ("Zero" for 0). */
export function integerInWordsIndian(n: bigint): string {
  if (n < BigInt(0)) throw new RangeError('integerInWordsIndian expects a non-negative number');
  if (n === BigInt(0)) return 'Zero';
  const parts: string[] = [];
  const crore = n / BigInt(10000000);
  let rest = n % BigInt(10000000);
  if (crore > BigInt(0)) parts.push(`${integerInWordsIndian(crore)} Crore`);
  const lakh = rest / BigInt(100000);
  rest %= BigInt(100000);
  if (lakh > BigInt(0)) parts.push(`${belowHundred(Number(lakh))} Lakh`);
  const thousand = rest / BigInt(1000);
  rest %= BigInt(1000);
  if (thousand > BigInt(0)) parts.push(`${belowHundred(Number(thousand))} Thousand`);
  if (rest > BigInt(0)) parts.push(belowThousand(Number(rest)));
  return parts.join(' ');
}

/**
 * Rupee amount in words, rounded half up to paise. Negative amounts start with "Minus".
 * Zero rupees with paise reads "Rupees Zero and Fifty Paise Only".
 */
export function amountInWords(n: number): string {
  if (!Number.isFinite(n)) throw new RangeError(`Not a finite amount: ${n}`);
  const r = roundHalfUp(Math.abs(n), 2);
  const [rupeesStr, paiseStr] = r.toFixed(2).split('.');
  const rupees = BigInt(rupeesStr);
  const paise = Number(paiseStr);
  const neg = n < 0 && (rupees > BigInt(0) || paise > 0);
  let s = `Rupees ${integerInWordsIndian(rupees)}`;
  if (paise) s += ` and ${belowHundred(paise)} Paise`;
  return `${neg ? 'Minus ' : ''}${s} Only`;
}

/** Indian digit grouping: 1234567.5 -> "12,34,567.50" (always two decimals). */
export function formatIndianAmount(n: number): string {
  const r = roundHalfUp(Math.abs(n), 2);
  const [i, f] = r.toFixed(2).split('.');
  const last3 = i.slice(-3);
  const head = i.slice(0, -3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${n < 0 && r !== 0 ? '-' : ''}${grouped}.${f}`;
}
