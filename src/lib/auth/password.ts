import bcrypt from "bcryptjs";

const ROUNDS = 10;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Minimum policy: 8+ chars with a letter and a digit. Returns an error message or null. */
export function passwordProblem(plain: string): string | null {
  if (plain.length < 8) return "Use at least 8 characters.";
  if (!/[A-Za-z]/.test(plain) || !/[0-9]/.test(plain)) return "Use at least one letter and one number.";
  return null;
}
