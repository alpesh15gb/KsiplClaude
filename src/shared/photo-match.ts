// Matching photo file names to people (used by the bulk photo page in the browser and by tests).
// Pure: no database, no browser APIs.

/** The file name without folders and extension, trimmed: "photos/EMP0012.jpg" -> "EMP0012". */
export function codeFromFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();
}

/**
 * Matches a file name to one person: by employee code first, then by machine ID, ignoring case and
 * leading zeros of a machine ID ("emp12" does not match "EMP0012", but "0012" matches machine ID "12").
 * A name can carry more after the code: "EMP0012 Ramesh.jpg".
 */
export function matchPhotoFile(name: string, roster: { id: string; code: string; biometricCode: string | null }[]): string | null {
  const full = codeFromFileName(name).toUpperCase();
  if (!full) return null;
  // "EMP0012 Ramesh Kumar.jpg" or "EMP0012_ramesh.jpg": try the whole name, then its first word.
  const keys = [...new Set([full, full.split(/[\s_]+/)[0]])].filter(Boolean);
  const num = (s: string) => (/^\d+$/.test(s) ? String(Number(s)) : s);
  for (const key of keys) {
    const byCode = roster.filter((r) => r.code.toUpperCase() === key);
    if (byCode.length === 1) return byCode[0].id;
    const byMachine = roster.filter((r) => r.biometricCode && num(r.biometricCode.toUpperCase()) === num(key));
    if (byMachine.length === 1) return byMachine[0].id;
  }
  return null;
}
