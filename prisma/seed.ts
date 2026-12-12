// Demo data for a quantity-surveying / construction consultancy in India.
// The reporting chain (MD > department heads > supervisors > staff) is SAMPLE
// data only; HR can configure any levels and any chain in the app.
//
// Run: npm run db:seed   (wipes and re-creates all demo data)
import { MODULE_SEEDS } from "./seed-modules";
import { PrismaClient, type RoleKey, type Gender, type BranchType, type WorkMode } from "@prisma/client";
import bcrypt from "bcryptjs";
import { encryptField } from "../src/lib/crypto";

const prisma = new PrismaClient();

export const DEMO_PASSWORD = "Demo@1234";

// Deterministic pseudo-random so every seed gives the same data.
let s = 20261210;
function rand() {
  s = (s * 1103515245 + 12345) & 0x7fffffff;
  return s / 0x7fffffff;
}
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
const digits = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 10)).join("");
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(rand() * 26))).join("");
const makePan = (surname: string) => `${letters(3)}P${surname[0].toUpperCase()}${digits(4)}${letters(1)}`;
const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const addMonths = (dt: Date, n: number) => new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + n, dt.getUTCDate()));

const BANKS = [
  { name: "HDFC Bank", ifsc: "HDFC0001", branch: "Baner, Pune" },
  { name: "ICICI Bank", ifsc: "ICIC0001", branch: "Shivajinagar, Pune" },
  { name: "State Bank of India", ifsc: "SBIN0001", branch: "Camp, Pune" },
  { name: "Axis Bank", ifsc: "UTIB0001", branch: "Thane West" },
  { name: "Kotak Mahindra Bank", ifsc: "KKBK0001", branch: "Andheri East, Mumbai" },
];

type Emp = {
  key: string;
  name: string;
  gender: Gender;
  dept: string;
  desig: string;
  branch: string;
  manager?: string;
  dotted?: string;
  roles?: RoleKey[];
  login?: boolean;
  type?: "PERM" | "PROB" | "CONT" | "INT";
  doj: [number, number, number];
  esi?: boolean;
  mode?: WorkMode;
  entity?: "SICPL" | "SBL";
};

async function wipe() {
  // Module rows first (they point at core rows), then core. Order matters for FKs.
  for (const m of [...MODULE_SEEDS].reverse()) await m.wipe(prisma);
  await prisma.auditLog.deleteMany();
  await prisma.approvalStep.deleteMany();
  await prisma.approvalRequest.deleteMany();
  await prisma.mobilePunchDetail.deleteMany();
  await prisma.rawPunch.deleteMany();
  await prisma.employeePunchLocation.deleteMany();
  await prisma.shiftAssignment.deleteMany();
  await prisma.employeeShiftPlan.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.shiftRotation.deleteMany();
  await prisma.weeklyOffPattern.deleteMany();
  await prisma.esiCoverage.deleteMany();
  await prisma.employeeBiometricIdentity.deleteMany();
  await prisma.geofence.deleteMany();
  await prisma.payrollSetting.deleteMany();
  await prisma.session.deleteMany();
  await prisma.otpRequest.deleteMany();
  await prisma.accessGrant.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.user.deleteMany();
  await prisma.reportingLineChange.deleteMany();
  await prisma.employeeJob.deleteMany();
  await prisma.projectMember.deleteMany();
  await prisma.project.deleteMany();
  await prisma.department.updateMany({ data: { headId: null, parentId: null } });
  await prisma.employee.updateMany({ data: { reportingManagerId: null, dottedLineManagerId: null } });
  await prisma.employee.deleteMany();
  await prisma.department.deleteMany();
  await prisma.designation.deleteMany();
  await prisma.grade.deleteMany();
  await prisma.branch.deleteMany();
  await prisma.costCentre.deleteMany();
  await prisma.stateRegistration.deleteMany();
  await prisma.legalEntity.deleteMany();
  await prisma.employmentType.deleteMany();
  await prisma.exitReason.deleteMany();
  await prisma.tenant.deleteMany();
}

async function main() {
  console.log("Clearing old data…");
  await wipe();

  const tenant = await prisma.tenant.create({
    data: {
      name: "Shree Infra Consultants",
      employeeCodePrefix: "SIC",
      leaveYearStartMonth: 1,
      workingWeek: { weekOff: [0], alternateSaturdaysOff: [2, 4] },
      managerScopeAllLevels: true, // demo: department heads see their whole tree
      setupCompletedAt: new Date(),
    },
  });
  const T = tenant.id;

  // ── Legal entities (group companies) ──
  const sicpl = await prisma.legalEntity.create({
    data: {
      tenantId: T, name: "Shree Infra Consultants Private Limited", tradeName: "Shree Infra", isDefault: true,
      pan: "AAKCS4821M", tan: "PNES12345F", gstin: "27AAKCS4821M1Z5", cin: "U74999PN2014PTC151234",
      pfEstablishmentCode: "PUPUN1234567000", esicCode: "33000123450001001",
      addressLine1: "4th Floor, Pride Icon, Baner Road", addressLine2: "Baner", city: "Pune", stateCode: "MH", pincode: "411045",
    },
  });
  const sbl = await prisma.legalEntity.create({
    data: {
      tenantId: T, name: "Shree Buildtech LLP", tradeName: "Shree Buildtech", pan: "ADKFS7731Q", gstin: "24ADKFS7731Q1Z2",
      addressLine1: "Sindhu Bhavan Road", city: "Ahmedabad", stateCode: "GJ", pincode: "380059",
    },
  });
  await prisma.stateRegistration.createMany({
    data: [
      { tenantId: T, legalEntityId: sicpl.id, stateCode: "MH", type: "PT", number: "27551234567P" },
      { tenantId: T, legalEntityId: sicpl.id, stateCode: "MH", type: "LWF", number: "MHLWF/PUN/0042" },
      { tenantId: T, legalEntityId: sicpl.id, stateCode: "MH", type: "SE", number: "PMC/SE/2014/88213" },
      { tenantId: T, legalEntityId: sbl.id, stateCode: "GJ", type: "PT", number: "PT/AMC/GJ/554021" },
    ],
  });

  const ccHO = await prisma.costCentre.create({ data: { tenantId: T, legalEntityId: sicpl.id, code: "CC-HO", name: "Head office overheads" } });
  const ccSite = await prisma.costCentre.create({ data: { tenantId: T, legalEntityId: sicpl.id, code: "CC-SITE", name: "Site execution" } });
  const ccQS = await prisma.costCentre.create({ data: { tenantId: T, legalEntityId: sicpl.id, code: "CC-QS", name: "QS consultancy" } });
  const ccSBL = await prisma.costCentre.create({ data: { tenantId: T, legalEntityId: sbl.id, code: "CC-SBL", name: "Buildtech civil works" } });

  // ── Branches ──
  const branchDefs: { code: string; name: string; type: BranchType; city: string; state: string; pin: string; addr: string; lat?: number; lng?: number; le: string }[] = [
    { code: "PUN-HO", name: "Pune Head Office", type: "OFFICE", city: "Pune", state: "MH", pin: "411045", addr: "4th Floor, Pride Icon, Baner Road", lat: 18.5596, lng: 73.7799, le: sicpl.id },
    { code: "MUM-BR", name: "Mumbai Branch", type: "OFFICE", city: "Mumbai", state: "MH", pin: "400069", addr: "Unit 12, Andheri Kurla Road, Andheri East", lat: 19.1136, lng: 72.8697, le: sicpl.id },
    { code: "SITE-HJW", name: "Hinjewadi Tower B Site", type: "PROJECT_SITE", city: "Pune", state: "MH", pin: "411057", addr: "Phase 2, Hinjewadi IT Park", lat: 18.5913, lng: 73.7389, le: sicpl.id },
    { code: "SITE-THN", name: "Thane Residency Site", type: "PROJECT_SITE", city: "Thane", state: "MH", pin: "400607", addr: "Ghodbunder Road, Kasarvadavali", lat: 19.2655, lng: 72.9686, le: sicpl.id },
    { code: "AMD-HO", name: "Ahmedabad Office", type: "OFFICE", city: "Ahmedabad", state: "GJ", pin: "380059", addr: "Sindhu Bhavan Road, Bodakdev", lat: 23.0395, lng: 72.5066, le: sbl.id },
    { code: "BLR-WH", name: "Bengaluru Store", type: "WAREHOUSE", city: "Bengaluru", state: "KA", pin: "560058", addr: "Peenya Industrial Area, Phase 2", le: sicpl.id },
  ];
  const br: Record<string, string> = {};
  for (const b of branchDefs) {
    br[b.code] = (
      await prisma.branch.create({
        data: { tenantId: T, legalEntityId: b.le, code: b.code, name: b.name, type: b.type, city: b.city, stateCode: b.state, pincode: b.pin, addressLine1: b.addr, latitude: b.lat, longitude: b.lng, geofenceRadiusM: b.type === "PROJECT_SITE" ? 300 : 150,
          attendanceSource: b.type === "PROJECT_SITE" ? "BOTH" : b.type === "WAREHOUSE" ? "MOBILE" : "BIOMETRIC",
          geofenceOutside: b.type === "PROJECT_SITE" ? "FLAG" : "BLOCK" },
      })
    ).id;
    if (b.lat != null && b.lng != null) {
      await prisma.geofence.create({ data: { tenantId: T, branchId: br[b.code], name: b.name, lat: b.lat, lng: b.lng, radiusM: b.type === "PROJECT_SITE" ? 300 : 200 } });
    }
  }
  await prisma.payrollSetting.create({ data: { tenantId: T } });

  // ── Masters ──
  const grades: Record<string, string> = {};
  for (const [i, g] of [["D1", 0], ["M3", 0], ["M2", 0], ["M1", 0], ["S2", 0], ["S1", 0], ["W1", 0]].entries()) {
    grades[g[0] as string] = (await prisma.grade.create({ data: { tenantId: T, name: g[0] as string, rank: i + 1 } })).id;
  }

  const etypes: Record<string, string> = {};
  for (const e of [
    { code: "PERM", name: "Permanent", defaultProbationMonths: 6, noticeDays: 30 },
    { code: "PROB", name: "Probation", defaultProbationMonths: 6, noticeDays: 15 },
    { code: "CONT", name: "Contract", noticeDays: 7, gratuityRule: "NONE" as const },
    { code: "FT", name: "Fixed-term", noticeDays: 30, endDateRequired: true, gratuityRule: "FIXED_TERM_PRO_RATA" as const },
    { code: "INT", name: "Intern", noticeDays: 0, pfDefault: false, esiDefault: false, gratuityRule: "NONE" as const },
    { code: "DW", name: "Daily wager", noticeDays: 0, gratuityRule: "NONE" as const },
  ]) {
    etypes[e.code] = (await prisma.employmentType.create({ data: { tenantId: T, ...e } })).id;
  }
  await prisma.exitReason.createMany({
    data: [
      ["Better opportunity", "VOLUNTARY", true], ["Higher studies", "VOLUNTARY", false], ["Relocation", "VOLUNTARY", false],
      ["Personal / family", "VOLUNTARY", false], ["Health", "OTHER", false], ["Retirement", "OTHER", false],
      ["End of contract", "INVOLUNTARY", false], ["Termination for misconduct", "INVOLUNTARY", false],
      ["Absconding", "INVOLUNTARY", false], ["Death", "OTHER", false], ["Other", "OTHER", false],
    ].map(([name, category, regrettable]) => ({ tenantId: T, name: name as string, category: category as "VOLUNTARY", regrettable: regrettable as boolean })),
  });

  const deptDefs: [string, string, string, string?][] = [
    ["MGT", "Management", "Directors and leadership"],
    ["QS", "Quantity Surveying", "Estimation, BOQ, rate analysis, measurement"],
    ["QS-RES", "QS: Residential", "Residential projects", "QS"],
    ["QS-COM", "QS: Commercial", "Commercial and IT parks", "QS"],
    ["EXE", "Site Execution", "Site supervision and execution"],
    ["PLB", "Planning & Billing", "Schedules, RA bills and client billing"],
    ["ACC", "Accounts", "Accounts, payments, statutory compliance"],
    ["HRA", "HR & Admin", "People operations and office admin"],
    ["PRC", "Procurement", "Vendor quotes and purchase orders"],
    ["CIV", "Civil Works", "Buildtech civil contracting"],
  ];
  const dept: Record<string, string> = {};
  for (const [code, name, description, parent] of deptDefs) {
    dept[code] = (
      await prisma.department.create({
        data: {
          tenantId: T, code, name, description, parentId: parent ? dept[parent] : null,
          costCentreId: code.startsWith("QS") ? ccQS.id : code === "EXE" ? ccSite.id : code === "CIV" ? ccSBL.id : ccHO.id,
        },
      })
    ).id;
  }

  const desigDefs: [string, string, number, string][] = [
    ["MD", "Managing Director", 1, "D1"],
    ["HOD", "Head of Department", 2, "M3"],
    ["PM", "Project Manager", 2, "M2"],
    ["SQS", "Senior Quantity Surveyor", 3, "M1"],
    ["SSUP", "Site Supervisor", 3, "S2"],
    ["QS", "Quantity Surveyor", 4, "S2"],
    ["BENG", "Billing Engineer", 4, "S2"],
    ["PLNG", "Planning Engineer", 4, "S2"],
    ["ACCT", "Accountant", 4, "S2"],
    ["HRE", "HR Executive", 4, "S2"],
    ["JQS", "Junior Quantity Surveyor", 5, "S1"],
    ["SENG", "Site Engineer", 5, "S1"],
    ["PURE", "Purchase Executive", 5, "S1"],
    ["OA", "Office Assistant", 6, "W1"],
    ["PTR", "Partner", 1, "D1"],
    ["SIC", "Site In-charge", 3, "S2"],
    ["FOR", "Foreman", 5, "W1"],
  ];
  const des: Record<string, string> = {};
  for (const [code, name, level, grade] of desigDefs) {
    des[code] = (await prisma.designation.create({ data: { tenantId: T, code, name, level, defaultGradeId: grades[grade] } })).id;
  }

  // ── Employees ──
  const emps: Emp[] = [
    { key: "anil", name: "Anil Mehta", gender: "MALE", dept: "MGT", desig: "MD", branch: "PUN-HO", roles: ["MD"], doj: [2014, 6, 2] },
    { key: "priya", name: "Priya Nair", gender: "FEMALE", dept: "HRA", desig: "HOD", branch: "PUN-HO", manager: "anil", roles: ["HR_ADMIN"], doj: [2017, 3, 15] },
    { key: "neha", name: "Neha Kulkarni", gender: "FEMALE", dept: "HRA", desig: "HRE", branch: "PUN-HO", manager: "priya", roles: ["HR_ADMIN"], doj: [2022, 8, 1] },
    { key: "ganesh", name: "Ganesh More", gender: "MALE", dept: "HRA", desig: "OA", branch: "PUN-HO", manager: "priya", doj: [2020, 1, 6], esi: true },

    { key: "ravi", name: "Ravi Kumar", gender: "MALE", dept: "QS", desig: "HOD", branch: "PUN-HO", manager: "anil", login: true, doj: [2016, 7, 11] },
    { key: "deepa", name: "Deepa Iyer", gender: "FEMALE", dept: "QS-COM", desig: "SQS", branch: "PUN-HO", manager: "ravi", login: true, doj: [2018, 4, 2] },
    { key: "arjun", name: "Arjun Deshmukh", gender: "MALE", dept: "QS-COM", desig: "QS", branch: "PUN-HO", manager: "deepa", login: true, doj: [2021, 2, 1] },
    { key: "meera", name: "Meera Shah", gender: "FEMALE", dept: "QS-COM", desig: "QS", branch: "PUN-HO", manager: "deepa", login: true, doj: [2022, 6, 20] },
    { key: "rohit", name: "Rohit Pawar", gender: "MALE", dept: "QS-COM", desig: "JQS", branch: "SITE-HJW", manager: "deepa", doj: [2025, 7, 1], type: "PROB", mode: "ON_SITE" },
    { key: "sneha", name: "Sneha Gokhale", gender: "FEMALE", dept: "QS-RES", desig: "SQS", branch: "MUM-BR", manager: "ravi", login: true, doj: [2019, 9, 9] },
    { key: "farhan", name: "Farhan Qureshi", gender: "MALE", dept: "QS-RES", desig: "QS", branch: "MUM-BR", manager: "sneha", doj: [2023, 1, 16] },
    { key: "pooja", name: "Pooja Rane", gender: "FEMALE", dept: "QS-RES", desig: "JQS", branch: "SITE-THN", manager: "sneha", doj: [2025, 11, 3], type: "PROB", mode: "ON_SITE" },
    { key: "vikas", name: "Vikas Yadav", gender: "MALE", dept: "QS-RES", desig: "JQS", branch: "MUM-BR", manager: "sneha", doj: [2024, 5, 6] },

    { key: "sunil", name: "Sunil Patil", gender: "MALE", dept: "EXE", desig: "PM", branch: "PUN-HO", manager: "anil", login: true, doj: [2015, 11, 23] },
    { key: "mahesh", name: "Mahesh Jadhav", gender: "MALE", dept: "EXE", desig: "SSUP", branch: "SITE-HJW", manager: "sunil", login: true, doj: [2019, 2, 18], mode: "ON_SITE" },
    { key: "santosh", name: "Santosh Shinde", gender: "MALE", dept: "EXE", desig: "SENG", branch: "SITE-HJW", manager: "mahesh", login: true, doj: [2023, 3, 1], esi: true, mode: "ON_SITE" },
    { key: "amol", name: "Amol Kadam", gender: "MALE", dept: "EXE", desig: "SENG", branch: "SITE-HJW", manager: "mahesh", doj: [2024, 1, 8], esi: true, mode: "ON_SITE" },
    { key: "kiran", name: "Kiran Bhosale", gender: "FEMALE", dept: "EXE", desig: "SENG", branch: "SITE-HJW", manager: "mahesh", doj: [2024, 9, 2], esi: true, type: "CONT", mode: "ON_SITE" },
    { key: "imran", name: "Imran Shaikh", gender: "MALE", dept: "EXE", desig: "SSUP", branch: "SITE-THN", manager: "sunil", login: true, doj: [2020, 10, 5], mode: "ON_SITE" },
    { key: "nitin", name: "Nitin Gaikwad", gender: "MALE", dept: "EXE", desig: "SENG", branch: "SITE-THN", manager: "imran", doj: [2022, 12, 12], esi: true, mode: "ON_SITE" },
    { key: "rahul", name: "Rahul Chavan", gender: "MALE", dept: "EXE", desig: "SENG", branch: "SITE-THN", manager: "imran", doj: [2025, 4, 14], esi: true, mode: "ON_SITE" },
    { key: "swati", name: "Swati Mane", gender: "FEMALE", dept: "EXE", desig: "SENG", branch: "SITE-THN", manager: "imran", doj: [2023, 8, 21], esi: true, mode: "ON_SITE" },

    { key: "aditya", name: "Aditya Joshi", gender: "MALE", dept: "PLB", desig: "HOD", branch: "PUN-HO", manager: "anil", login: true, doj: [2017, 1, 9] },
    { key: "shruti", name: "Shruti Bapat", gender: "FEMALE", dept: "PLB", desig: "BENG", branch: "PUN-HO", manager: "aditya", dotted: "ravi", doj: [2021, 10, 4] },
    { key: "yash", name: "Yash Thakur", gender: "MALE", dept: "PLB", desig: "PLNG", branch: "PUN-HO", manager: "aditya", doj: [2022, 4, 18] },
    { key: "tanvi", name: "Tanvi Sawant", gender: "FEMALE", dept: "PLB", desig: "BENG", branch: "MUM-BR", manager: "aditya", dotted: "sneha", doj: [2024, 2, 12] },

    { key: "kavita", name: "Kavita Joshi", gender: "FEMALE", dept: "ACC", desig: "HOD", branch: "PUN-HO", manager: "anil", roles: ["PAYROLL_ADMIN"], doj: [2016, 2, 1] },
    { key: "manoj", name: "Manoj Agarwal", gender: "MALE", dept: "ACC", desig: "ACCT", branch: "PUN-HO", manager: "kavita", doj: [2019, 6, 3] },
    { key: "sakshi", name: "Sakshi Jain", gender: "FEMALE", dept: "ACC", desig: "ACCT", branch: "PUN-HO", manager: "kavita", doj: [2023, 7, 10] },

    { key: "harish", name: "Harish Reddy", gender: "MALE", dept: "PRC", desig: "PURE", branch: "BLR-WH", manager: "sunil", doj: [2021, 5, 17] },
    { key: "lata", name: "Lata Pillai", gender: "FEMALE", dept: "PRC", desig: "PURE", branch: "MUM-BR", manager: "sunil", doj: [2022, 9, 26], type: "CONT" },

    // Shree Buildtech LLP (second legal entity)
    { key: "hitesh", name: "Hitesh Patel", gender: "MALE", dept: "CIV", desig: "PTR", branch: "AMD-HO", manager: "anil", entity: "SBL", doj: [2019, 4, 1] },
    { key: "jignesh", name: "Jignesh Desai", gender: "MALE", dept: "CIV", desig: "SIC", branch: "AMD-HO", manager: "hitesh", entity: "SBL", login: true, doj: [2021, 6, 15], mode: "ON_SITE" },
    { key: "bhavesh", name: "Bhavesh Solanki", gender: "MALE", dept: "CIV", desig: "FOR", branch: "AMD-HO", manager: "jignesh", entity: "SBL", esi: true, doj: [2023, 1, 2], mode: "ON_SITE" },
    { key: "komal", name: "Komal Parmar", gender: "FEMALE", dept: "CIV", desig: "FOR", branch: "AMD-HO", manager: "jignesh", entity: "SBL", esi: true, doj: [2023, 2, 2], mode: "ON_SITE" },
    { key: "dinesh", name: "Dinesh Chauhan", gender: "MALE", dept: "CIV", desig: "FOR", branch: "AMD-HO", manager: "jignesh", entity: "SBL", esi: true, doj: [2023, 3, 2], mode: "ON_SITE" },
  ];

  const ids: Record<string, string> = {};
  const mobiles: Record<string, string> = {};
  let n = 1;
  const branchState = Object.fromEntries(branchDefs.map((b) => [b.code, b.state]));
  const branchCity = Object.fromEntries(branchDefs.map((b) => [b.code, b.city]));

  for (const e of emps) {
    const code = `SIC${String(n).padStart(4, "0")}`;
    const [first, last] = e.name.split(" ");
    const level = desigDefs.find((x) => x[0] === e.desig)![2];
    const dobYear = level === 1 ? 1972 + Math.floor(rand() * 4) : level <= 2 ? 1979 + Math.floor(rand() * 6) : 1988 + Math.floor(rand() * 12);
    const mobile = `${pick(["98", "97", "99", "88", "70", "90", "93"])}${digits(8)}`;
    mobiles[e.key] = mobile;
    const doj = d(...e.doj);
    const typeCode = e.type ?? "PERM";
    const pan = makePan(last);
    const state = branchState[e.branch];
    const addr = {
      line1: pick(["Flat 302, Ganga Heights", "B-14, Sai Park", "12, Shivneri Society", "A-701, Lodha Splendora", "Room 5, Shanti Niwas", "C-9, Sun Residency"]),
      line2: pick(["Aundh", "Wakad", "Kothrud", "Kasarvadavali", "Andheri East", "Bodakdev"]),
      city: branchCity[e.branch],
      stateCode: state,
      pincode: branchDefs.find((b) => b.code === e.branch)!.pin,
    };
    const employee = await prisma.employee.create({
      data: {
        tenantId: T,
        code,
        biometricCode: String(1000 + n),
        fullName: e.name,
        preferredName: first,
        dateOfBirth: d(dobYear, 1 + Math.floor(rand() * 12), 1 + Math.floor(rand() * 27)),
        gender: e.gender,
        maritalStatus: rand() > 0.4 ? "MARRIED" : "SINGLE",
        bloodGroup: pick(["A+", "B+", "O+", "AB+", "O-", "B-"]),
        fatherOrSpouseName: `${pick(["Ramesh", "Suresh", "Vinod", "Mohan", "Prakash", "Dilip"])} ${last}`,
        mobile,
        personalEmail: `${first.toLowerCase()}.${last.toLowerCase()}${digits(2)}@gmail.com`,
        workEmail: `${first}.${last}@shreeinfra.in`.toLowerCase(),
        whatsappOptIn: rand() > 0.3,
        currentAddress: addr,
        permanentAddress: addr,
        panEnc: encryptField(pan),
        panLast4: pan.slice(-4),
        aadhaarLast4: digits(4),
        uan: `10${digits(10)}`,
        esicIp: e.esi ? `33${digits(8)}` : null,
        pfApplicable: typeCode !== "INT",
        esiApplicable: !!e.esi,
        ptApplicable: true,
        legalEntityId: e.entity === "SBL" ? sbl.id : sicpl.id,
        branchId: br[e.branch],
        departmentId: dept[e.dept],
        designationId: des[e.desig],
        gradeId: grades[desigDefs.find((x) => x[0] === e.desig)![3]],
        employmentTypeId: etypes[typeCode],
        contractorName: typeCode === "CONT" ? "Sai Manpower Services" : null,
        costCentreId: e.entity === "SBL" ? ccSBL.id : e.dept === "EXE" ? ccSite.id : e.dept.startsWith("QS") ? ccQS.id : ccHO.id,
        workMode: e.mode ?? "OFFICE",
        attendanceSource: e.key === "harish" || e.key === "lata" ? "MOBILE" : null, // field purchase staff punch from the phone
        pfOption: level <= 2 ? "FULL_WAGES_EMPLOYEE_ONLY" : "CEILING",
        dateOfJoining: doj,
        probationStatus: typeCode === "PROB" ? "ON_PROBATION" : typeCode === "PERM" ? "CONFIRMED" : "NOT_APPLICABLE",
        confirmationDueDate: typeCode === "PROB" ? addMonths(doj, 6) : null,
        confirmationDate: typeCode === "PERM" ? addMonths(doj, 6) : null,
        noticeDays: level <= 2 ? 90 : typeCode === "CONT" ? 7 : 30,
        status: "ACTIVE",
      },
    });
    ids[e.key] = employee.id;
    await prisma.employeeBiometricIdentity.create({ data: { tenantId: T, employeeId: employee.id, ebioCode: employee.biometricCode!, validFrom: doj } });
    if (e.esi) {
      await prisma.esiCoverage.create({ data: { tenantId: T, employeeId: employee.id, periodStart: d(2026, 10, 1), covered: true, periodStartWagesPaise: BigInt(1850000 + Math.floor(rand() * 300000)), reason: "Wages under ₹21,000 at period start" } });
    }

    const bank = pick(BANKS);
    const acct = digits(rand() > 0.5 ? 14 : 11);
    await prisma.employeeBankAccount.create({
      data: {
        employeeId: employee.id, holderName: e.name, accountNumberEnc: encryptField(acct), accountLast4: acct.slice(-4),
        ifsc: `${bank.ifsc}${digits(2)}`, bankName: bank.name, branchName: bank.branch, accountType: "SAVINGS", effectiveFrom: doj,
      },
    });
    await prisma.emergencyContact.create({
      data: { employeeId: employee.id, name: `${pick(["Sunita", "Rajesh", "Lakshmi", "Prakash", "Asha", "Vijay"])} ${last}`, relationship: pick(["Spouse", "Father", "Mother", "Brother"]), mobile: `${pick(["98", "94", "77"])}${digits(8)}` },
    });
    n++;
  }

  // Reporting lines + join history (second pass so managers exist)
  for (const e of emps) {
    const emp = await prisma.employee.update({
      where: { id: ids[e.key] },
      data: { reportingManagerId: e.manager ? ids[e.manager] : null, dottedLineManagerId: e.dotted ? ids[e.dotted] : null },
    });
    await prisma.employeeJob.create({
      data: {
        tenantId: T, employeeId: emp.id, effectiveFrom: emp.dateOfJoining!, changeType: "JOIN", legalEntityId: emp.legalEntityId,
        branchId: emp.branchId, departmentId: emp.departmentId, designationId: emp.designationId, gradeId: emp.gradeId,
        employmentTypeId: emp.employmentTypeId, costCentreId: emp.costCentreId, reportingManagerId: emp.reportingManagerId,
        functionalManagerId: emp.dottedLineManagerId, workMode: emp.workMode, workStateCode: branchState[e.branch],
      },
    });
  }
  // A past manager change, so history views have something to show
  await prisma.reportingLineChange.create({
    data: { tenantId: T, employeeId: ids.meera, lineType: "REPORTING", oldManagerId: ids.ravi, newManagerId: ids.deepa, effectiveFrom: d(2024, 4, 1), status: "APPLIED", reason: "Deepa took over the commercial QS team" },
  });
  // A scheduled (future-dated) change
  await prisma.reportingLineChange.create({
    data: { tenantId: T, employeeId: ids.vikas, lineType: "REPORTING", oldManagerId: ids.sneha, newManagerId: ids.deepa, effectiveFrom: d(2027, 1, 1), status: "SCHEDULED", reason: "Moving to commercial QS from January" },
  });

  const heads: Record<string, string> = { MGT: "anil", QS: "ravi", "QS-COM": "deepa", "QS-RES": "sneha", EXE: "sunil", PLB: "aditya", ACC: "kavita", HRA: "priya", PRC: "sunil", CIV: "hitesh" };
  for (const [code, key] of Object.entries(heads)) await prisma.department.update({ where: { id: dept[code] }, data: { headId: ids[key] } });

  // One exited employee (hidden from directory and org chart)
  await prisma.employee.create({
    data: {
      tenantId: T, code: `SIC${String(n).padStart(4, "0")}`, biometricCode: String(1000 + n), fullName: "Prakash Naik", gender: "MALE",
      legalEntityId: sicpl.id, branchId: br["SITE-HJW"], departmentId: dept.EXE, designationId: des.SENG, employmentTypeId: etypes.PERM,
      reportingManagerId: ids.mahesh, status: "EXITED", dateOfJoining: d(2021, 3, 1), dateOfExit: d(2026, 9, 30), mobile: `98${digits(8)}`,
    },
  });
  n++;
  // One new joiner still in draft (added by HR, not yet invited)
  await prisma.employee.create({
    data: {
      tenantId: T, code: `SIC${String(n).padStart(4, "0")}`, biometricCode: String(1000 + n), fullName: "Aisha Khan", preferredName: "Aisha", gender: "FEMALE",
      legalEntityId: sicpl.id, branchId: br["PUN-HO"], departmentId: dept["QS-COM"], designationId: des.JQS, employmentTypeId: etypes.PROB,
      reportingManagerId: ids.deepa, status: "DRAFT", dateOfJoining: d(2026, 12, 15), mobile: `91${digits(8)}`, probationStatus: "ON_PROBATION",
    },
  });
  n++;
  await prisma.tenant.update({ where: { id: T }, data: { nextEmployeeSeq: n } });

  // Projects
  const p1 = await prisma.project.create({ data: { tenantId: T, code: "HJW-TB", name: "Hinjewadi Tower B", clientName: "Kalpataru Developers", branchId: br["SITE-HJW"], managerEmployeeId: ids.sunil, costCentreId: ccSite.id, startDate: d(2025, 3, 1), status: "ACTIVE" } });
  const p2 = await prisma.project.create({ data: { tenantId: T, code: "THN-RES", name: "Thane Residency Phase 2", clientName: "Puranik Homes", branchId: br["SITE-THN"], managerEmployeeId: ids.sunil, costCentreId: ccSite.id, startDate: d(2025, 9, 15), status: "ACTIVE" } });
  await prisma.project.create({ data: { tenantId: T, code: "BKC-OFF", name: "BKC Office Fit-out (QS only)", clientName: "Aster Realty", branchId: br["MUM-BR"], managerEmployeeId: ids.sneha, costCentreId: ccQS.id, startDate: d(2026, 1, 10), status: "ON_HOLD" } });
  for (const k of ["mahesh", "santosh", "amol", "kiran", "rohit"]) await prisma.projectMember.create({ data: { projectId: p1.id, employeeId: ids[k], fromDate: d(2025, 3, 1) } });
  for (const k of ["imran", "nitin", "rahul", "swati", "pooja"]) await prisma.projectMember.create({ data: { projectId: p2.id, employeeId: ids[k], fromDate: d(2025, 9, 15) } });

  // ── Shifts, weekly offs and plans ──
  const shGen = await prisma.shift.create({ data: { tenantId: T, code: "GEN", name: "General", startTime: "09:30", endTime: "18:30", breakMinutes: 60, colour: "#0B6E73" } });
  const shSite = await prisma.shift.create({ data: { tenantId: T, code: "SITE", name: "Site day", startTime: "08:00", endTime: "17:00", breakMinutes: 60, graceInMin: 15, colour: "#E9A23B" } });
  const shNight = await prisma.shift.create({ data: { tenantId: T, code: "NGT", name: "Night (site security)", startTime: "22:00", endTime: "06:00", crossesMidnight: true, breakMinutes: 30, colour: "#4B5563" } });
  await prisma.shift.create({ data: { tenantId: T, code: "FLEX", name: "Flexible 8 hours", type: "FLEXIBLE", startTime: "08:00", endTime: "20:00", bandStart: "08:00", bandEnd: "20:00", coreStart: "11:00", coreEnd: "16:00", requiredMinutes: 480, breakMinutes: 30 } });
  const woOffice = await prisma.weeklyOffPattern.create({ data: { tenantId: T, name: "Sunday + 2nd and 4th Saturday", rule: { days: [0], saturdays: [2, 4] }, isDefault: true } });
  const woSite = await prisma.weeklyOffPattern.create({ data: { tenantId: T, name: "Sunday only", rule: { days: [0], saturdays: [] } } });
  await prisma.shiftRotation.create({ data: { tenantId: T, name: "Site 6 days day, 1 off", cycleDays: 7, steps: [0, 1, 2, 3, 4, 5].map((day) => ({ day, shiftId: shSite.id })).concat([{ day: 6, weeklyOff: true } as never]) } });
  void shNight;
  for (const e of emps) {
    const site = (e.mode ?? "OFFICE") === "ON_SITE";
    await prisma.employeeShiftPlan.create({ data: { tenantId: T, employeeId: ids[e.key], validFrom: d(...e.doj), shiftId: site ? shSite.id : shGen.id, weeklyOffPatternId: site ? woSite.id : woOffice.id } });
  }
  // Field purchase staff may punch from the phone at the Bengaluru store and both project sites
  const fences = await prisma.geofence.findMany({ where: { tenantId: T, branch: { code: { in: ["SITE-HJW", "SITE-THN"] } } } });
  const blrFence = await prisma.geofence.create({ data: { tenantId: T, branchId: br["BLR-WH"], name: "Peenya store gate", lat: 13.0285, lng: 77.5197, radiusM: 150 } });
  for (const k of ["harish", "lata"]) {
    for (const f of [...fences, blrFence]) await prisma.employeePunchLocation.create({ data: { tenantId: T, employeeId: ids[k], geofenceId: f.id, validFrom: d(2026, 1, 1) } });
  }
  // One phone punch from outside the assigned locations, waiting for the manager or HR
  const punchAt = new Date(Date.UTC(2026, 11, 10, 4, 12)); // 09:42 IST
  const raw = await prisma.rawPunch.create({
    data: { tenantId: T, dedupeKey: "seed-mobile-lata-1", source: "MOBILE", employeeId: ids.lata, punchLocal: new Date(Date.UTC(2026, 11, 10, 9, 42)), punchUtc: punchAt, direction: "IN", gpsLat: 19.0596, gpsLng: 72.8295, flags: ["OUTSIDE_GEOFENCE"], payload: { note: "Vendor visit, Bandra" } },
  });
  await prisma.mobilePunchDetail.create({ data: { tenantId: T, rawPunchId: raw.id, lat: 19.0596, lng: 72.8295, accuracyM: 18, insideGeofence: false, clientAt: punchAt } });
  const appr = await prisma.approvalRequest.create({
    data: { tenantId: T, module: "attendance", requestType: "MOBILE_PUNCH_OUTSIDE", entityType: "RawPunch", entityId: raw.id, requesterEmployeeId: ids.lata,
      summary: { title: "Phone punch outside assigned locations", when: "10 Dec 2026, 9:42 AM", where: "About 4 km from Mumbai Branch", reason: "Vendor visit, Bandra" } },
  });
  await prisma.approvalStep.createMany({ data: [
    { tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: ids.sunil, source: "RULE" },
    { tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: ids.priya, source: "RULE" },
  ] });
  await prisma.mobilePunchDetail.update({ where: { rawPunchId: raw.id }, data: { approvalRequestId: appr.id } });

  // ── Users & roles ──
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const users: Record<string, string> = {};
  for (const e of emps.filter((x) => x.roles || x.login)) {
    const [first, last] = e.name.split(" ");
    const u = await prisma.user.create({
      data: { tenantId: T, name: e.name, email: `${first}.${last}@shreeinfra.in`.toLowerCase(), phone: mobiles[e.key], passwordHash: hash, employeeId: ids[e.key] },
    });
    users[e.key] = u.id;
  }
  for (const e of emps.filter((x) => x.roles)) {
    for (const role of e.roles!) {
      await prisma.userRole.create({ data: { tenantId: T, userId: users[e.key], role, grantedById: role === "MD" ? null : users.anil } });
    }
  }
  // Neha is an HR assistant who runs people work without seeing pay (spec §3.5 switch)
  await prisma.userRole.updateMany({ where: { userId: users.neha, role: "HR_ADMIN" }, data: { canSeeSalary: false } });
  // External CA as auditor, no employee record
  const ca = await prisma.user.create({ data: { tenantId: T, name: "CA Rakesh Bansal", email: "rakesh@bansalassociates.in", phone: "9000000002", passwordHash: hash } });
  await prisma.userRole.create({ data: { tenantId: T, userId: ca.id, role: "AUDITOR", grantedById: users.anil } });
  // Access grant example: "Ravi can approve timesheets for Planning & Billing"
  await prisma.accessGrant.create({ data: { tenantId: T, granteeUserId: users.ravi, action: "APPROVE_TIMESHEETS", scopeType: "DEPARTMENT", scopeIds: [dept.PLB], createdById: users.priya } });

  // ── Module demo data (prisma/seed-modules) ──
  const projectIds = Object.fromEntries((await prisma.project.findMany({ where: { tenantId: T }, select: { id: true, code: true } })).map((p) => [p.code, p.id]));
  for (const m of MODULE_SEEDS) {
    console.log(`Seeding module: ${m.key}`);
    await m.seed({ prisma, tenantId: T, emp: ids, users, dept, branch: br, project: projectIds });
  }

  console.log("Seeded:", { employees: await prisma.employee.count(), users: await prisma.user.count(), branches: branchDefs.length });
  console.log(`Demo password for every login: ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
