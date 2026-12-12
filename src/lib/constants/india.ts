// Indian states and union territories with ISO 3166-2:IN style codes.
// `pt` marks states/UTs that levy Professional Tax on salaried employees
// (used by payroll later; verify slabs in the payroll module).

export type IndianState = { code: string; name: string; pt: boolean; ut?: boolean };

export const INDIAN_STATES: IndianState[] = [
  { code: "AN", name: "Andaman and Nicobar Islands", pt: false, ut: true },
  { code: "AP", name: "Andhra Pradesh", pt: true },
  { code: "AR", name: "Arunachal Pradesh", pt: false },
  { code: "AS", name: "Assam", pt: true },
  { code: "BR", name: "Bihar", pt: true },
  { code: "CH", name: "Chandigarh", pt: false, ut: true },
  { code: "CT", name: "Chhattisgarh", pt: false },
  { code: "DH", name: "Dadra and Nagar Haveli and Daman and Diu", pt: false, ut: true },
  { code: "DL", name: "Delhi", pt: false, ut: true },
  { code: "GA", name: "Goa", pt: false },
  { code: "GJ", name: "Gujarat", pt: true },
  { code: "HR", name: "Haryana", pt: false },
  { code: "HP", name: "Himachal Pradesh", pt: false },
  { code: "JK", name: "Jammu and Kashmir", pt: false, ut: true },
  { code: "JH", name: "Jharkhand", pt: true },
  { code: "KA", name: "Karnataka", pt: true },
  { code: "KL", name: "Kerala", pt: true },
  { code: "LA", name: "Ladakh", pt: false, ut: true },
  { code: "LD", name: "Lakshadweep", pt: false, ut: true },
  { code: "MP", name: "Madhya Pradesh", pt: true },
  { code: "MH", name: "Maharashtra", pt: true },
  { code: "MN", name: "Manipur", pt: true },
  { code: "ML", name: "Meghalaya", pt: true },
  { code: "MZ", name: "Mizoram", pt: true },
  { code: "NL", name: "Nagaland", pt: true },
  { code: "OR", name: "Odisha", pt: true },
  { code: "PY", name: "Puducherry", pt: true, ut: true },
  { code: "PB", name: "Punjab", pt: true },
  { code: "RJ", name: "Rajasthan", pt: false },
  { code: "SK", name: "Sikkim", pt: true },
  { code: "TN", name: "Tamil Nadu", pt: true },
  { code: "TG", name: "Telangana", pt: true },
  { code: "TR", name: "Tripura", pt: true },
  { code: "UP", name: "Uttar Pradesh", pt: false },
  { code: "UT", name: "Uttarakhand", pt: false },
  { code: "WB", name: "West Bengal", pt: true },
];

export const STATE_BY_CODE = Object.fromEntries(INDIAN_STATES.map((s) => [s.code, s]));

export function stateName(code: string | null | undefined): string {
  if (!code) return "—";
  return STATE_BY_CODE[code]?.name ?? code;
}

// Validation patterns for Indian identifiers.
export const PATTERNS = {
  pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  tan: /^[A-Z]{4}[0-9]{5}[A-Z]$/,
  gstin: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  aadhaarLast4: /^[0-9]{4}$/,
  uan: /^[0-9]{12}$/,
  esic: /^[0-9]{10}([0-9]{7})?$/,
  ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  mobile: /^[6-9][0-9]{9}$/,
  pincode: /^[1-9][0-9]{5}$/,
  bankAccount: /^[0-9]{9,18}$/,
};

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
