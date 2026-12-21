// Column-level encryption for PAN and bank account numbers (spec §4.4).
// AES-256-GCM; key from FIELD_ENCRYPTION_KEY (see key() below).
// Stored format: v1:<iv b64>:<tag b64>:<ciphertext b64>
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Either 64 hex characters (used as the key as is) or a random passphrase of 32+
// characters (hashed with SHA-256 into the key), so it can be typed into a
// hosting dashboard from any password generator.
function key(): Buffer {
  const raw = (process.env.FIELD_ENCRYPTION_KEY ?? "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (raw.length >= 32) return createHash("sha256").update(raw, "utf8").digest();
  throw new Error("FIELD_ENCRYPTION_KEY must be 64 hex characters or a random passphrase of 32+ characters. See .env.example.");
}

export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ct.toString("base64")}`;
}

export function decryptField(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [v, iv, tag, ct] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Unrecognised encrypted value");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

export function last4(value: string): string {
  return value.replace(/\s+/g, "").slice(-4);
}

/** Encrypts a file for storage: iv (12 bytes) + auth tag (16 bytes) + ciphertext. */
export function encryptBytes(plain: Uint8Array): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]);
}

export function decryptBytes(stored: Uint8Array): Buffer {
  const b = Buffer.from(stored);
  if (b.length < 28) throw new Error("Unrecognised encrypted file");
  const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
