// Columns of the employee Excel sheet (template, import and export share them).
// Client-safe: no DB or server imports, so the import page can show the same
// column names and help text the server checks against.
//
// Headers are matched loosely on import (case, spaces, "*" and punctuation are
// ignored), and each column also accepts a few other names, including the ones
// from the old Employee Master sheet (EmployeeId, DateOfJoin, EnrollmentId...),
// so a sheet exported from the old system can be imported after a little tidy-up.

export type SheetListName =
  | "companies"
  | "branches"
  | "departments"
  | "designations"
  | "grades"
  | "employmentTypes"
  | "costCentres"
  | "managers"
  | "shifts"
  | "weeklyOffs"
  | "gender"
  | "marital"
  | "bloodGroup"
  | "yesNo"
  | "workMode"
  | "paymentMode"
  | "accountType"
  | "attendanceSource"
  | "status"
  | "states";

/** text = General; code = forced Text format (keeps leading zeros, long numbers); date = dd-mmm-yyyy. */
export type SheetColumnKind = "text" | "code" | "date";

export type SheetColumn = {
  key: SheetKey;
  header: string;
  group: "Employee" | "Job" | "Attendance" | "Statutory" | "Bank" | "Address";
  /** always = every row; new = needed to add a new person (updates may leave it blank). */
  required?: "always" | "new";
  kind: SheetColumnKind;
  list?: SheetListName;
  width: number;
  help: string;
  example: string;
  aliases?: string[];
};

export const SHEET_KEYS = [
  "code", "fullName", "firstName", "middleName", "lastName", "status", "gender", "dateOfBirth", "dateOfJoining", "maritalStatus",
  "fatherOrSpouseName", "bloodGroup", "mobile", "workEmail", "personalEmail",
  "company", "branch", "department", "designation", "grade", "employmentType", "costCentre", "workMode", "reportingManager",
  "biometricCode", "attendanceSource", "shift", "weeklyOff",
  "pan", "aadhaar", "uan", "pfMemberId", "esicIp", "pfApplicable", "epsMember", "esiApplicable", "ptApplicable",
  "paymentMode", "bankHolderName", "bankName", "bankBranch", "bankAccountNumber", "ifsc", "accountType",
  "currentAddress", "currentCity", "currentState", "currentPincode", "permanentAddress", "permanentCity", "permanentState", "permanentPincode",
] as const;
export type SheetKey = (typeof SHEET_KEYS)[number];

export const SHEET_COLUMNS: SheetColumn[] = [
  // Employee
  { key: "code", header: "Employee ID", group: "Employee", required: "always", kind: "code", width: 14, help: "The employee code. A code already in the app updates that person; a new code adds a new person. Codes are never reused.", example: "GN0004", aliases: ["EmployeeId", "Employee Code", "Emp Code", "Code"] },
  { key: "fullName", header: "Full name", group: "Employee", required: "new", kind: "text", width: 28, help: "Name as per PAN. If you only have first, middle and last names, you can add FirstName, MiddleName and LastName columns instead and we join them.", example: "A Lingeswar Rao", aliases: ["Name", "Employee Name"] },
  { key: "status", header: "Status", group: "Employee", kind: "text", list: "status", width: 12, help: "For new people: Active (default) or Draft. For people already in the app this is shown for reference; exits and notice are done on the profile.", example: "Active" },
  { key: "gender", header: "Gender", group: "Employee", kind: "text", list: "gender", width: 10, help: "Male, Female or Other.", example: "Male" },
  { key: "dateOfBirth", header: "Date of birth", group: "Employee", kind: "date", width: 14, help: "A date, like 15-Aug-1990. Must be before the joining date.", example: "15-Aug-1990", aliases: ["DateOfBirth", "DOB"] },
  { key: "dateOfJoining", header: "Date of joining", group: "Employee", required: "new", kind: "date", width: 15, help: "A date, like 01-Apr-2024.", example: "01-Apr-2024", aliases: ["DateOfJoin", "DateOfJoining", "DOJ", "Joining date"] },
  { key: "maritalStatus", header: "Marital status", group: "Employee", kind: "text", list: "marital", width: 13, help: "Single, Married, Divorced or Widowed.", example: "Married" },
  { key: "fatherOrSpouseName", header: "Father or spouse name", group: "Employee", kind: "text", width: 24, help: "Used on statutory forms and payslips.", example: "A Rama Rao", aliases: ["Father Name", "Fathers Name", "Spouse Name"] },
  { key: "bloodGroup", header: "Blood group", group: "Employee", kind: "text", list: "bloodGroup", width: 11, help: "A+, A-, B+, B-, AB+, AB-, O+ or O-.", example: "O+" },
  { key: "mobile", header: "Mobile", group: "Employee", kind: "code", width: 13, help: "10-digit mobile number starting with 6, 7, 8 or 9. Used for the app login and alerts.", example: "9876543210", aliases: ["Mobile Number", "Phone", "MobileNo"] },
  { key: "workEmail", header: "Work email", group: "Employee", kind: "text", width: 26, help: "Office email address, if they have one.", example: "lingeswar@company.com", aliases: ["EmailId", "Email", "Official Email"] },
  { key: "personalEmail", header: "Personal email", group: "Employee", kind: "text", width: 26, help: "Personal email address.", example: "lingeswar@gmail.com" },
  // Job
  { key: "company", header: "Company", group: "Job", kind: "text", list: "companies", width: 24, help: "The legal entity they are employed by. Leave blank to use the branch's company.", example: "Keystone Infra Pvt Ltd", aliases: ["Legal entity"] },
  { key: "branch", header: "Branch or site", group: "Job", required: "new", kind: "text", list: "branches", width: 20, help: "Where they work. Name or branch code from the list.", example: "HO Hyderabad", aliases: ["Location", "Branch", "Site"] },
  { key: "department", header: "Department", group: "Job", required: "new", kind: "text", list: "departments", width: 20, help: "From the list in Master data.", example: "Civil" },
  { key: "designation", header: "Designation", group: "Job", required: "new", kind: "text", list: "designations", width: 24, help: "From the list in Master data.", example: "Site Engineer" },
  { key: "grade", header: "Grade", group: "Job", kind: "text", list: "grades", width: 10, help: "Leave blank to use the designation's default grade.", example: "Grade1" },
  { key: "employmentType", header: "Employment type", group: "Job", required: "new", kind: "text", list: "employmentTypes", width: 16, help: "From the list in Master data. Sets the probation period, notice days and PF/ESI defaults.", example: "Regular", aliases: ["EmploymentType"] },
  { key: "costCentre", header: "Cost centre", group: "Job", kind: "text", list: "costCentres", width: 14, help: "Code or name. Leave blank to use the department's cost centre.", example: "CC-HYD", aliases: ["JVLocation"] },
  { key: "workMode", header: "Work mode", group: "Job", kind: "text", list: "workMode", width: 11, help: "Office, On site or Field. Blank means Office for new people.", example: "On site" },
  { key: "reportingManager", header: "Reporting manager", group: "Job", kind: "text", list: "managers", width: 30, help: "Pick from the list (Name [Employee ID]) or type just the Employee ID. The manager can also be a new person in this same sheet.", example: "A Naveen Kumar [YLR0159]", aliases: ["ReportingManager", "Manager"] },
  // Attendance
  { key: "biometricCode", header: "Machine ID", group: "Attendance", kind: "code", width: 12, help: "The person's ID on the biometric machine (eBioServer). Letters and digits only.", example: "1023", aliases: ["EnrollmentId", "Biometric ID", "Machine Code", "Device ID"] },
  { key: "attendanceSource", header: "Attendance by", group: "Attendance", kind: "text", list: "attendanceSource", width: 16, help: "As per branch (default), Biometric, Mobile app or Both.", example: "As per branch", aliases: ["SwipeType", "Attendance source"] },
  { key: "shift", header: "Shift", group: "Attendance", kind: "text", list: "shifts", width: 16, help: "Shift code or name from Shifts. Applies from today, or from the joining date for people who join later.", example: "GENERAL", aliases: ["ShiftType"] },
  { key: "weeklyOff", header: "Weekly off", group: "Attendance", kind: "text", list: "weeklyOffs", width: 18, help: "A weekly-off pattern from Shifts. Needed with a shift; blank uses the default pattern.", example: "Sunday off", aliases: ["Weekly off pattern"] },
  // Statutory
  { key: "pan", header: "PAN", group: "Statutory", kind: "code", width: 13, help: "Like ABCDE1234F. Stored encrypted. In an exported sheet it shows as XXXXXX234F; leave that as it is to keep the stored PAN.", example: "ABCDE1234F", aliases: ["PANNumber", "PAN No"] },
  { key: "aadhaar", header: "Aadhaar (last 4)", group: "Statutory", kind: "code", width: 15, help: "Only the last 4 digits are kept. You can type all 12 digits; we keep the last 4 and drop the rest.", example: "1234", aliases: ["Aadhaar", "AadharNumber", "Aadhar", "AadhaarNumber"] },
  { key: "uan", header: "UAN", group: "Statutory", kind: "code", width: 14, help: "12-digit Universal Account Number.", example: "100123456789", aliases: ["UANNumber"] },
  { key: "pfMemberId", header: "PF member ID", group: "Statutory", kind: "code", width: 24, help: "PF account number with this company, like TSHYD1234567000/0001234.", example: "TSHYD1234567000/0001234", aliases: ["PFNumber", "PF Number", "PF No"] },
  { key: "esicIp", header: "ESIC IP number", group: "Statutory", kind: "code", width: 15, help: "10 digits (or 17).", example: "5112345678", aliases: ["ESINumber", "ESIC Number", "ESI Number"] },
  { key: "pfApplicable", header: "PF applicable", group: "Statutory", kind: "text", list: "yesNo", width: 12, help: "Yes or No. Blank uses the employment type's default for new people.", example: "Yes", aliases: ["PFApplicable"] },
  { key: "epsMember", header: "EPS member", group: "Statutory", kind: "text", list: "yesNo", width: 11, help: "Yes or No (pension scheme).", example: "Yes", aliases: ["EPSApplicable"] },
  { key: "esiApplicable", header: "ESI applicable", group: "Statutory", kind: "text", list: "yesNo", width: 12, help: "Yes or No. Blank uses the employment type's default for new people.", example: "No", aliases: ["ESIApplicable"] },
  { key: "ptApplicable", header: "PT applicable", group: "Statutory", kind: "text", list: "yesNo", width: 12, help: "Yes or No (professional tax).", example: "Yes", aliases: ["PTApplicable"] },
  // Bank
  { key: "paymentMode", header: "Salary paid by", group: "Bank", kind: "text", list: "paymentMode", width: 14, help: "Bank transfer, Cheque or Cash. With Cheque or Cash, bank details are optional.", example: "Bank transfer", aliases: ["PaymentMode", "Payment Mode"] },
  { key: "bankHolderName", header: "Account holder", group: "Bank", kind: "text", width: 24, help: "Name on the bank account. Blank uses the full name.", example: "A Lingeswar Rao", aliases: ["BeneficiaryName", "Beneficiary Name"] },
  { key: "bankName", header: "Bank name", group: "Bank", kind: "text", width: 22, help: "Like State Bank of India.", example: "State Bank of India", aliases: ["Bank"] },
  { key: "bankBranch", header: "Bank branch", group: "Bank", kind: "text", width: 18, help: "Branch of the bank.", example: "Ameerpet", aliases: ["BankBranch"] },
  { key: "bankAccountNumber", header: "Account number", group: "Bank", kind: "code", width: 20, help: "9 to 18 digits. Stored encrypted. In an exported sheet it shows as XXXXXX1234; leave that as it is to keep the stored account.", example: "123456789012", aliases: ["BankAccountNumber", "Account No", "Bank Account"] },
  { key: "ifsc", header: "IFSC", group: "Bank", kind: "code", width: 13, help: "11 characters, like SBIN0001234.", example: "SBIN0001234", aliases: ["IFSCCode", "IFSC Code"] },
  { key: "accountType", header: "Account type", group: "Bank", kind: "text", list: "accountType", width: 12, help: "Savings (default), Current or Salary.", example: "Savings" },
  // Address
  { key: "currentAddress", header: "Current address", group: "Address", kind: "text", width: 34, help: "House, street and area.", example: "Flat 201, Sai Residency, Ameerpet" },
  { key: "currentCity", header: "Current city", group: "Address", kind: "text", width: 14, help: "City or town.", example: "Hyderabad" },
  { key: "currentState", header: "Current state", group: "Address", kind: "text", list: "states", width: 16, help: "State name from the list.", example: "Telangana" },
  { key: "currentPincode", header: "Current PIN", group: "Address", kind: "code", width: 11, help: "6 digits.", example: "500016" },
  { key: "permanentAddress", header: "Permanent address", group: "Address", kind: "text", width: 34, help: "House, street and area.", example: "H No 4-12, Main Road" },
  { key: "permanentCity", header: "Permanent city", group: "Address", kind: "text", width: 14, help: "City or town.", example: "Vijayawada" },
  { key: "permanentState", header: "Permanent state", group: "Address", kind: "text", list: "states", width: 16, help: "State name from the list.", example: "Andhra Pradesh" },
  { key: "permanentPincode", header: "Permanent PIN", group: "Address", kind: "code", width: 13, help: "6 digits.", example: "520001" },
];

/** Columns that are read on import but never written to the template or export. */
export const EXTRA_IMPORT_COLUMNS: { key: SheetKey; aliases: string[] }[] = [
  { key: "firstName", aliases: ["FirstName", "First Name"] },
  { key: "middleName", aliases: ["MiddleName", "Middle Name"] },
  { key: "lastName", aliases: ["LastName", "Last Name", "Surname"] },
];

/** Lower-case letters and digits only: "Date of joining *" → "dateofjoining". */
export function normHeader(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const HEADER_INDEX: Map<string, SheetKey> = (() => {
  const m = new Map<string, SheetKey>();
  for (const c of SHEET_COLUMNS) {
    m.set(normHeader(c.header), c.key);
    m.set(normHeader(c.key), c.key);
    for (const a of c.aliases ?? []) if (!m.has(normHeader(a))) m.set(normHeader(a), c.key);
  }
  for (const c of EXTRA_IMPORT_COLUMNS) for (const a of c.aliases) m.set(normHeader(a), c.key);
  return m;
})();

/** Which app field a sheet header means, or null for columns we don't read. */
export function keyForHeader(header: string): SheetKey | null {
  return HEADER_INDEX.get(normHeader(header)) ?? null;
}

/** Fixed lists (the rest come from the masters). */
export const FIXED_LISTS = {
  gender: ["Male", "Female", "Other"],
  marital: ["Single", "Married", "Divorced", "Widowed"],
  yesNo: ["Yes", "No"],
  workMode: ["Office", "On site", "Field"],
  paymentMode: ["Bank transfer", "Cheque", "Cash"],
  accountType: ["Savings", "Current", "Salary"],
  attendanceSource: ["As per branch", "Biometric", "Mobile app", "Both"],
  status: ["Active", "Draft"],
} as const;

/** Header of the column the error report adds in front. */
export const PROBLEMS_HEADER = "Import problems";
export const RESULT_HEADER = "Import result";

/** Most rows one import may hold (the server checks them all at once). */
export const MAX_IMPORT_ROWS = 5000;
/** Rows saved per request, so a big sheet never runs into a request time limit. */
export const IMPORT_CHUNK = 150;
