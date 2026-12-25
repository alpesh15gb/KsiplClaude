// Form fields shared by the contractor and worker sheets.
export const CONTRACTOR_FIELDS = [
  { name: "name", label: "Contractor or firm name", required: true },
  { name: "contactPerson", label: "Contact person" },
  { name: "mobile", label: "Mobile" },
  { name: "email", label: "Email" },
  { name: "address", label: "Address", type: "textarea" as const },
  { name: "pan", label: "PAN" },
  { name: "gstin", label: "GSTIN" },
  { name: "pfCode", label: "PF establishment code", hint: "The contractor's own PF registration" },
  { name: "esiCode", label: "ESI employer code" },
  { name: "licenceNumber", label: "Labour licence number", hint: "Licence under the Contract Labour Act for work at our establishment" },
  { name: "licenceValidTo", label: "Licence valid to", type: "date" as const },
  { name: "licenceMaxWorkers", label: "Most workers the licence allows", type: "number" as const },
  { name: "workOrderRef", label: "Work order or agreement number" },
  { name: "status", label: "Status", type: "select" as const, options: [{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Not working with us now" }] },
  { name: "note", label: "Note", type: "textarea" as const },
];

export const SKILL_OPTIONS = [
  { value: "UNSKILLED", label: "Unskilled" },
  { value: "SEMI_SKILLED", label: "Semi-skilled" },
  { value: "SKILLED", label: "Skilled" },
  { value: "HIGHLY_SKILLED", label: "Highly skilled" },
];

export function workerFields(sites: { value: string; label: string }[]) {
  return [
    { name: "fullName", label: "Full name", required: true },
    { name: "fatherName", label: "Father's or husband's name" },
    { name: "gender", label: "Gender", type: "select" as const, options: [{ value: "", label: "Not given" }, { value: "MALE", label: "Male" }, { value: "FEMALE", label: "Female" }, { value: "OTHER", label: "Other" }] },
    { name: "dateOfBirth", label: "Date of birth", type: "date" as const },
    { name: "mobile", label: "Mobile" },
    { name: "aadhaarLast4", label: "Aadhaar, last 4 digits", hint: "Only the last 4 digits are kept" },
    { name: "uan", label: "UAN (PF)" },
    { name: "esicIp", label: "ESIC IP number" },
    { name: "skill", label: "Skill", type: "select" as const, options: SKILL_OPTIONS },
    { name: "trade", label: "Trade or work", hint: "Mason, helper, bar bender, electrician…" },
    { name: "dailyWage", label: "Daily wage (₹)", type: "number" as const, required: true, step: "0.01" },
    { name: "projectId", label: "Site", type: "select" as const, options: [{ value: "", label: "Not set" }, ...sites] },
    { name: "machineCode", label: "Number on the site's attendance machine", hint: "Enrol the worker on the machine with this number. Their punches then fill the muster by themselves." },
    { name: "startDate", label: "Started on", type: "date" as const, required: true },
    { name: "endDate", label: "Last day", type: "date" as const, hint: "Fill this in when they leave" },
  ];
}
