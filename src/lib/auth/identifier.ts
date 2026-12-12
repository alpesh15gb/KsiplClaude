// Login identifiers: an email address or an Indian mobile number.

export type Identifier = { kind: "email"; value: string } | { kind: "phone"; value: string };

/** Normalises "+91 98765 43210", "098765-43210", "9876543210" -> "9876543210". */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/[^0-9]/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9][0-9]{9}$/.test(digits) ? digits : null;
}

export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

export function parseIdentifier(raw: string): Identifier | null {
  const v = raw.trim();
  if (v.includes("@")) {
    const email = normalizeEmail(v);
    return email ? { kind: "email", value: email } : null;
  }
  const phone = normalizePhone(v);
  return phone ? { kind: "phone", value: phone } : null;
}
