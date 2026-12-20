// Employee Excel sheet: the xlsx writer/reader, cell parsing, and the import
// (check → save → re-import) against hrms_test.
import { beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { decryptField } from "@/lib/crypto";
import { readWorkbook } from "@/lib/excel/read";
import { writeWorkbook } from "@/lib/excel/workbook";
import { buildTemplate, checkImport, exportEmployeesXlsx, problemReport, saveImport } from "@/lib/services/employee-sheet";
import { SHEET_COLUMNS } from "@/lib/services/employee-sheet-columns";
import { findTable, isMasked, managerCodeOf, normMobile, parseDate, parseState } from "@/lib/services/employee-sheet-parse";
import { parseDirectoryParams } from "@/lib/services/employee-schemas";
import { createTenant, createUser, prisma, resetDb, type TestTenant } from "./helpers/db";

describe("cell parsing", () => {
  it("reads dates in the usual Indian and Excel forms", () => {
    expect(parseDate(45383)).toBe("2024-04-01"); // Excel serial
    expect(parseDate("01-04-2024")).toBe("2024-04-01"); // day first
    expect(parseDate("1/4/2024")).toBe("2024-04-01");
    expect(parseDate("01-Apr-2024")).toBe("2024-04-01");
    expect(parseDate("2024-04-01")).toBe("2024-04-01");
    expect(parseDate("31-02-2024")).toBeNull();
    expect(parseDate("soon")).toBeNull();
  });
  it("normalises mobiles, states, masks and manager codes", () => {
    expect(normMobile("+91 98765 43210")).toBe("9876543210");
    expect(normMobile("09876543210")).toBe("9876543210");
    expect(parseState("Telangana")).toBe("TG");
    expect(parseState("tn")).toBe("TN");
    expect(isMasked("XXXXXX234F")).toBe(true);
    expect(isMasked("XXXX XXXX 1234")).toBe(true);
    expect(isMasked("ABCDE1234F")).toBe(false);
    expect(managerCodeOf("Ravi Kumar [E001]")).toBe("E001");
    expect(managerCodeOf("E002")).toBe("E002");
  });
});

describe("xlsx writer and reader", () => {
  it("round-trips text, numbers, dates and leading zeros", () => {
    const buf = writeWorkbook({
      title: "t",
      sheets: [
        {
          name: "Employees",
          columns: [
            { header: "Employee ID", required: true, kind: "code", group: "Employee" },
            { header: "Date of joining", kind: "date", group: "Employee", list: "status" },
            { header: "Note", group: "Job" },
          ],
          rows: [
            ["E001", new Date("2024-04-01T00:00:00Z"), "A & B <c>"],
            ["0042", null, 12.5],
          ],
          blankRows: 10,
        },
      ],
      lists: { status: ["Active", "Draft"] },
    });
    const sheets = readWorkbook(buf, "t.xlsx");
    const main = sheets.find((s) => s.name === "Employees")!;
    expect(sheets.find((s) => s.name === "Lists")?.hidden).toBe(true);
    const table = findTable(sheets)!;
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0].cells[0]).toBe("E001");
    expect(parseDate(table.rows[0].cells[1])).toBe("2024-04-01");
    expect(table.rows[0].cells[2]).toBe("A & B <c>");
    expect(table.rows[1].cells[0]).toBe("0042");
    expect(main.rows.length).toBeGreaterThanOrEqual(4);
  });
  it("reads CSV and refuses files that aren't spreadsheets", () => {
    const sheets = readWorkbook(Buffer.from('Employee ID,Full name\nE1,"Rao, A"\n'), "a.csv");
    expect(sheets[0].rows[1]).toEqual(["E1", "Rao, A"]);
    expect(() => readWorkbook(Buffer.from("not a zip"), "a.xlsx")).toThrow();
  });
});

// ─── Import against the database ──────────────────────────────────────────

let t: TestTenant;
let hr: AppContext;
const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}

/** A sheet in the import layout with the given rows (by header). */
function sheet(rows: Record<string, string | number>[], headers = SHEET_COLUMNS.map((c) => c.header)) {
  return writeWorkbook({
    title: "x",
    sheets: [{ name: "Employees", columns: headers.map((h) => ({ header: h })), rows: rows.map((r) => headers.map((h) => r[h] ?? null)) }],
  });
}

describe("employee import", () => {
  beforeAll(async () => {
    await resetDb();
    t = await createTenant();
    const T = t.tenant.id;
    await prisma.branch.create({ data: { tenantId: T, legalEntityId: t.legalEntity.id, code: "HYD", name: "Hyderabad Site", stateCode: "TG" } });
    await prisma.department.create({ data: { tenantId: T, code: "CIV", name: "Civil" } });
    await prisma.designation.create({ data: { tenantId: T, name: "Site Engineer", level: 3 } });
    await prisma.designation.create({ data: { tenantId: T, name: "Supervisor", level: 4 } });
    await prisma.employmentType.create({ data: { tenantId: T, code: "PERM", name: "Permanent", defaultProbationMonths: 6 } });
    const u = await createUser(t, { name: "HR", email: `hr-${uniq}@example.test`, withEmployee: true, roles: ["HR_ADMIN"] });
    hr = await contextFor(u);
  });

  const base = {
    "Branch or site": "Hyderabad Site",
    Department: "civil",
    Designation: "Site Engineer",
    "Employment type": "Permanent",
    "Date of joining": "01-04-2024",
  };

  it("checks every row and saves nothing", async () => {
    const file = sheet([
      { "Employee ID": "K100", "Full name": "Anil Rao", Mobile: "9876543210", PAN: "ABCDE1234F", "Account number": "123456789012", IFSC: "SBIN0001234", ...base },
      { "Employee ID": "K101", "Full name": "Bala Devi", "Reporting manager": "Anil Rao [K100]", "Salary paid by": "Cash", ...base, Designation: "Supervisor" },
      { "Employee ID": "K102", "Full name": "Chandu", ...base, Department: "Plumbing" },
      { "Employee ID": "K103", "Full name": "Dup Mobile", Mobile: "98765 43210", ...base },
      { "Employee ID": "K100", "Full name": "Twice", ...base },
      { "Full name": "No code", ...base },
    ]);
    const c = await checkImport(hr, file, "a.xlsx");
    expect(c.total).toBe(6);
    expect(c.counts.create).toBe(2);
    expect(c.counts.error).toBe(4);
    const byRow = new Map(c.rows.map((r) => [r.row, r]));
    expect(byRow.get(4)!.errors.join()).toMatch(/Plumbing/);
    expect(byRow.get(5)!.errors.join()).toMatch(/also used by K100/);
    expect(byRow.get(6)!.errors.join()).toMatch(/twice/);
    expect(byRow.get(7)!.errors.join()).toMatch(/Employee ID is missing/);
    expect(c.order).toEqual([2, 3]); // manager first
    expect(await prisma.employee.count({ where: { tenantId: t.tenant.id, code: { startsWith: "K1" } } })).toBe(0);

    const report = readWorkbook(await problemReport(hr, file, "a.xlsx"), "r.xlsx");
    expect(report[0].rows[0][0]).toBe("Import result");
    expect(report[0].rows[1][0]).toBe("Fix this row");
  });

  it("saves new people with encrypted PAN and bank, job history and manager", async () => {
    const file = sheet([
      { "Employee ID": "K100", "Full name": "Anil Rao", Mobile: "9876543210", PAN: "ABCDE1234F", "Account number": "123456789012", IFSC: "SBIN0001234", ...base },
      { "Employee ID": "K101", "Full name": "Bala Devi", "Reporting manager": "Anil Rao [K100]", "Salary paid by": "Cash", ...base, Designation: "Supervisor" },
    ]);
    const c = await checkImport(hr, file, "a.xlsx");
    const r = await saveImport(hr, file, "a.xlsx", c.order);
    expect(r.failed).toEqual([]);
    expect(r.created).toBe(2);
    const anil = await prisma.employee.findFirstOrThrow({ where: { tenantId: t.tenant.id, code: "K100" }, include: { bankAccounts: true, jobs: true } });
    expect(anil.panLast4).toBe("234F");
    expect(decryptField(anil.panEnc!)).toBe("ABCDE1234F");
    expect(anil.bankAccounts[0].accountLast4).toBe("9012");
    expect(decryptField(anil.bankAccounts[0].accountNumberEnc)).toBe("123456789012");
    expect(anil.jobs).toHaveLength(1);
    expect(anil.probationStatus).toBe("ON_PROBATION");
    const bala = await prisma.employee.findFirstOrThrow({ where: { tenantId: t.tenant.id, code: "K101" } });
    expect(bala.reportingManagerId).toBe(anil.id);
    expect(bala.paymentMode).toBe("CASH");

    // The same file again changes nothing.
    const again = await checkImport(hr, file, "a.xlsx");
    expect(again.counts.unchanged).toBe(2);
    expect(again.order).toEqual([]);
  });

  it("round-trips an export, keeps masked values and records job changes", async () => {
    const { file } = await exportEmployeesXlsx(hr, parseDirectoryParams({ status: "ALL" }));
    const sheets = readWorkbook(file, "e.xlsx");
    const table = findTable(sheets)!;
    const codeAt = table.keys.indexOf("code");
    const panAt = table.keys.indexOf("pan");
    const desAt = table.keys.indexOf("designation");
    const anilRow = table.rows.find((r) => r.cells[codeAt] === "K100")!;
    expect(anilRow.cells[panAt]).toBe("XXXXXX234F");
    // Unchanged export imports as no change.
    const c0 = await checkImport(hr, file, "e.xlsx");
    expect(c0.counts.error).toBe(0);
    expect(c0.counts.update).toBe(0);

    // Edit one designation and import it back.
    anilRow.cells[desAt] = "Supervisor";
    const edited = writeWorkbook({
      title: "x",
      sheets: [{ name: "Employees", columns: table.headers.map((h) => ({ header: h })), rows: table.rows.map((r) => r.cells.map((v) => (typeof v === "boolean" ? String(v) : v))) }],
    });
    const c1 = await checkImport(hr, edited, "e.xlsx");
    expect(c1.counts.update).toBe(1);
    expect(c1.rows.find((r) => r.code === "K100")!.changes).toContain("Designation");
    await saveImport(hr, edited, "e.xlsx", c1.order);
    const anil = await prisma.employee.findFirstOrThrow({ where: { tenantId: t.tenant.id, code: "K100" }, include: { designation: true, jobs: { orderBy: { effectiveFrom: "asc" } } } });
    expect(anil.designation?.name).toBe("Supervisor");
    expect(anil.panLast4).toBe("234F");
    expect(anil.jobs.map((j) => j.changeType)).toEqual(["JOIN", "REDESIGNATION"]);
  });

  it("blocks reporting loops and reads the old Employee Master headers", async () => {
    const loop = sheet([{ "Employee ID": "K100", "Reporting manager": "K101" }], ["Employee ID", "Reporting manager"]);
    const c = await checkImport(hr, loop, "l.xlsx");
    expect(c.rows[0].errors.join()).toMatch(/reporting loop/);

    const old = sheet(
      [{ EmployeeId: "K200", FirstName: "Ganesh", LastName: "Babu", Location: "Hyderabad Site", Department: "Civil", Designation: "Site Engineer", "Employment type": "Permanent", DOJ: "15-Jun-2023", Gender: "M", AadharNumber: "123412341234" }],
      ["EmployeeId", "FirstName", "LastName", "Location", "Department", "Designation", "Employment type", "DOJ", "Gender", "AadharNumber", "Section"],
    );
    const c2 = await checkImport(hr, old, "old.xlsx");
    expect(c2.counts.create).toBe(1);
    expect(c2.unknownHeaders).toContain("Section");
    await saveImport(hr, old, "old.xlsx", c2.order);
    const g = await prisma.employee.findFirstOrThrow({ where: { tenantId: t.tenant.id, code: "K200" } });
    expect(g.fullName).toBe("Ganesh Babu");
    expect(g.aadhaarLast4).toBe("1234");
    expect(g.gender).toBe("MALE");
  });

  it("checks a 2,000-row sheet quickly", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ "Employee ID": `B${i + 1}`, "Full name": `Bulk Person ${i + 1}`, Mobile: String(7000000000 + i), ...base }));
    const started = Date.now();
    const c = await checkImport(hr, sheet(rows), "bulk.xlsx");
    expect(c.counts.create).toBe(2000);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("builds a template with the master lists", async () => {
    const tpl = await buildTemplate(hr);
    const sheets = readWorkbook(tpl, "t.xlsx");
    const lists = sheets.find((s) => s.name === "Lists")!;
    expect(lists.hidden).toBe(true);
    expect(lists.rows.flat()).toContain("Site Engineer");
    expect(lists.rows.flat()).toContain("Hyderabad Site");
    expect(sheets.find((s) => s.name === "Instructions")).toBeTruthy();
  });
});
