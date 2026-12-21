// Employee documents against hrms_test: upload (encrypted), access, verify,
// replace, expiry overview and reminders. One tenant, deleted afterwards.
//   hr (HR Admin)  md (MD)  mgr ── e1, e2   other (no team)
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import { decideDocument, documentFile, documentOverview, employeeDocuments, expiryState, sendExpiryReminders, sniffDocument, uploadDocument } from "@/lib/services/documents";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};

async function person(key: string, opts: { managerKey?: string; roles?: ("MD" | "HR_ADMIN")[] } = {}): Promise<User> {
  const u = await createUser(t, { name: `Doc ${key}`, email: `doc-${key}-${uniq}@example.test`, withEmployee: true, managerId: opts.managerKey ? emp[opts.managerKey] : null, roles: opts.roles ?? [] });
  if (u.employeeId) emp[key] = u.employeeId;
  return u;
}
async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}
function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.status}: ${r.error}`);
  return r.data;
}
const pdf = (tag: string) => ({ name: `${tag}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${tag} ${uniq}\n%%EOF`) });
const png = { name: "photo.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]) };

async function deleteTenantRows(tenantId: string) {
  await prisma.session.deleteMany({ where: { user: { tenantId } } });
  const tables = (await prisma.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenantId'`).map((r) => r.table_name);
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'public' AND c.relname <> p.relname`;
  const done = new Set<string>();
  const order: string[] = [];
  const visit = (table: string, path: Set<string>) => {
    if (done.has(table) || path.has(table)) return;
    path.add(table);
    for (const e of edges) if (e.parent === table && tables.includes(e.child)) visit(e.child, path);
    path.delete(table);
    done.add(table);
    order.push(table);
  };
  for (const table of tables) visit(table, new Set());
  for (const table of order) await prisma.$executeRawUnsafe(`DELETE FROM "public"."${table.replace(/"/g, '""')}" WHERE "tenantId" = $1`, tenantId);
  await prisma.tenant.delete({ where: { id: tenantId } });
}

describe("document helpers", () => {
  it("knows file types from their bytes and how close an expiry is", () => {
    expect(sniffDocument(pdf("x").bytes)?.mime).toBe("application/pdf");
    expect(sniffDocument(png.bytes)?.mime).toBe("image/png");
    expect(sniffDocument(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(expiryState(null, "2027-01-01")).toBe("none");
    expect(expiryState("2026-12-31", "2027-01-01")).toBe("expired");
    expect(expiryState("2027-01-31", "2027-01-01")).toBe("due");
    expect(expiryState("2027-03-01", "2027-01-01")).toBe("soon");
    expect(expiryState("2027-06-01", "2027-01-01")).toBe("ok");
  });
});

describe("employee documents", () => {
  let licence = "";

  beforeAll(async () => {
    t = await createTenant(`Documents Test ${uniq}`);
    const users: Record<string, User> = {};
    users.hr = await person("hr", { roles: ["HR_ADMIN"] });
    users.md = await person("md", { roles: ["MD"] });
    users.mgr = await person("mgr");
    users.e1 = await person("e1", { managerKey: "mgr" });
    users.e2 = await person("e2", { managerKey: "mgr" });
    users.other = await person("other");
    for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
  });

  afterAll(async () => {
    if (t) await deleteTenantRows(t.tenant.id);
  });

  it("stores the file encrypted, keeps only the last 4 of the number, and waits for HR when the employee uploads", async () => {
    const file = pdf("dl");
    licence = must(await uploadDocument(ctx.e1, { employeeId: emp.e1, type: "DRIVING_LICENCE", number: "MH12 20110012345", expiresOn: "2027-01-20" }, file)).id;
    const row = await prisma.employeeDocument.findUniqueOrThrow({ where: { id: licence } });
    expect(row.status).toBe("PENDING");
    expect(row.numberLast4).toBe("2345");
    expect(Buffer.from(row.dataEnc).includes(Buffer.from("%PDF"))).toBe(false);
    const back = must(await documentFile(ctx.e1, licence));
    expect(Buffer.compare(back.bytes, Buffer.from(file.bytes))).toBe(0);
    expect(back.mimeType).toBe("application/pdf");
    expect((await uploadDocument(ctx.e1, { employeeId: emp.e1, type: "OTHER" }, file)).ok).toBe(false); // same file twice
    expect((await uploadDocument(ctx.e1, { employeeId: emp.e1, type: "OTHER" }, { name: "x.html", bytes: new TextEncoder().encode("<html>") })).ok).toBe(false);
    const hrUpload = must(await uploadDocument(ctx.hr, { employeeId: emp.e2, type: "AADHAAR" }, pdf("aadhaar")));
    expect((await prisma.employeeDocument.findUniqueOrThrow({ where: { id: hrUpload.id } })).status).toBe("VERIFIED");
  });

  it("lets each person see only what they should", async () => {
    expect((await uploadDocument(ctx.e2, { employeeId: emp.e1, type: "OTHER" }, pdf("nope"))).ok).toBe(false);
    expect((await uploadDocument(ctx.mgr, { employeeId: emp.e1, type: "OTHER" }, pdf("nope2"))).ok).toBe(false);
    const team = must(await employeeDocuments(ctx.mgr, emp.e1));
    expect(team.current).toHaveLength(1);
    expect(team.can.files).toBe(false);
    expect((await documentFile(ctx.mgr, licence)).ok).toBe(false);
    expect((await documentFile(ctx.e2, licence)).ok).toBe(false);
    expect((await documentFile(ctx.other, licence)).ok).toBe(false);
    expect((await employeeDocuments(ctx.other, emp.e1)).ok).toBe(false);
    expect(must(await documentFile(ctx.md, licence)).fileName).toBe("dl.pdf");
    expect((await decideDocument(ctx.md, { id: licence, decision: "VERIFY" })).ok).toBe(false);
    const audits = await prisma.auditLog.count({ where: { tenantId: t.tenant.id, action: "document.download" } });
    expect(audits).toBeGreaterThanOrEqual(2);
  });

  it("HR verifies or sends back, and a new copy replaces the old one", async () => {
    expect((await decideDocument(ctx.hr, { id: licence, decision: "REJECT" })).ok).toBe(false); // needs a reason
    must(await decideDocument(ctx.hr, { id: licence, decision: "REJECT", reason: "Back side is missing" }));
    const note = await prisma.workNotification.findFirst({ where: { tenantId: t.tenant.id, recipientEmployeeId: emp.e1, kind: "document.rejected" } });
    expect(note?.title).toMatch(/sent back/);
    must(await decideDocument(ctx.hr, { id: licence, decision: "VERIFY" }));
    const renewed = must(await uploadDocument(ctx.hr, { employeeId: emp.e1, type: "DRIVING_LICENCE", expiresOn: "2047-01-19", replaces: licence }, pdf("dl-renewed")));
    const docs = must(await employeeDocuments(ctx.hr, emp.e1));
    expect(docs.current.map((d) => d.id)).toEqual([renewed.id]);
    expect(docs.archived.map((d) => d.id)).toEqual([licence]);
  });

  it("lists what has run out or soon will, and reminds the person and HR once per stage", async () => {
    const med = must(await uploadDocument(ctx.hr, { employeeId: emp.e2, type: "MEDICAL_FITNESS", expiresOn: "2027-01-25" }, pdf("med")));
    must(await uploadDocument(ctx.hr, { employeeId: emp.e2, type: "SAFETY_TRAINING", expiresOn: "2026-12-30" }, pdf("safety")));
    const o = must(await documentOverview(ctx.hr, "2027-01-02"));
    expect(o.expired.map((d) => d.title)).toEqual(["Safety training certificate"]);
    expect(o.due.map((d) => d.id)).toEqual([med.id]);
    expect(o.missing.some((m) => m.id === emp.e1 && m.missing.includes("Photograph"))).toBe(true);
    expect(o.missing.some((m) => m.id === emp.e2 && m.missing.length === 1)).toBe(true); // has Aadhaar, no photo
    const teamView = must(await documentOverview(ctx.mgr, "2027-01-02"));
    expect(teamView.scope).toBe("team");
    expect(teamView.pending).toEqual([]);
    expect((await documentOverview(ctx.e1)).ok).toBe(false);

    const first = await sendExpiryReminders(t.tenant.id, "2027-01-02");
    expect(first.reminded).toBe(2);
    expect((await sendExpiryReminders(t.tenant.id, "2027-01-03")).reminded).toBe(0);
    expect((await sendExpiryReminders(t.tenant.id, "2027-01-20")).reminded).toBe(1); // medical: 5 days left
    const toE2 = await prisma.workNotification.count({ where: { tenantId: t.tenant.id, recipientEmployeeId: emp.e2, kind: "document.expiry" } });
    const toHr = await prisma.workNotification.count({ where: { tenantId: t.tenant.id, recipientEmployeeId: emp.hr, kind: "document.expiry" } });
    expect(toE2).toBe(3);
    expect(toHr).toBe(3);
  });
});
