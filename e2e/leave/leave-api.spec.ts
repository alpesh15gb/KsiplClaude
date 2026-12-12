import { expect, request as pw, test, type APIRequestContext } from "@playwright/test";
import { api, token, who } from "./helpers";

type Card = { leaveTypeId: string; code: string; available: number | null; pending: number };

test.describe.serial("leave API", () => {
  let meera: ReturnType<typeof api>, deepa: ReturnType<typeof api>, priya: ReturnType<typeof api>, arjun: ReturnType<typeof api>;
  let clId = "";
  let freeDay = "";

  let ctx: APIRequestContext;
  test.beforeAll(async ({ baseURL }) => {
    ctx = await pw.newContext({ baseURL });
    const request = ctx;
    meera = api(request, await token(request, who.meera));
    deepa = api(request, await token(request, who.deepa));
    priya = api(request, await token(request, who.priya));
    arjun = api(request, await token(request, who.arjun));
  });
  test.afterAll(async () => ctx.dispose());

  const balance = async (code: string) => {
    const j = await (await meera.get("/balances")).json();
    return (j.data.cards as Card[]).find((c) => c.code === code)!;
  };

  test("signed-out calls are refused", async ({ request }) => {
    expect((await request.get("/api/v1/leave/balances")).status()).toBe(401);
  });

  test("employee sees balances and leave types", async () => {
    const cl = await balance("CL");
    expect(cl.available).not.toBeNull();
    clId = cl.leaveTypeId;
    const types = await (await meera.get("/types")).json();
    expect(types.data.length).toBeGreaterThan(3);
  });

  test("preview counts days and shows Deepa as approver", async () => {
    // A working day with no leave of Meera's on it yet
    const mine = await (await meera.get("/requests?scope=mine&status=ACTIVE")).json();
    const busy = (mine.data as { dayLines: { date: string; status: string }[] }[]).flatMap((r) => r.dayLines.filter((d) => d.status === "ACTIVE").map((d) => d.date));
    for (let n = 3; n < 40 && !freeDay; n++) {
      const d = new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10);
      if (busy.includes(d)) continue;
      const p = await (await meera.post("/preview", { leaveTypeId: clId, from: d, to: d })).json();
      if (p.data?.days.total === 1 && p.data.validation.errors.length === 0) freeDay = d;
    }
    expect(freeDay).not.toBe("");
    const p = await (await meera.post("/preview", { leaveTypeId: clId, from: freeDay, to: freeDay, fromPortion: "FIRST_HALF", toPortion: "FIRST_HALF" })).json();
    expect(p.data.days.total).toBe(0.5);
    expect(p.data.chain[0].name).toContain("Deepa");
  });

  test("apply → manager approves → balance drops → cancel gives it back", async () => {
    const before = await balance("CL");
    const created = await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, fromPortion: "FIRST_HALF", toPortion: "FIRST_HALF", reason: "E2E test" });
    expect(created.status()).toBe(201);
    const id = (await created.json()).data.id as string;
    expect((await balance("CL")).pending).toBe(before.pending + 0.5);

    const inbox = await (await deepa.get("/approvals")).json();
    expect((inbox.data as { id: string }[]).some((i) => i.id === id)).toBe(true);

    const badReject = await deepa.post(`/approvals/${id}/decide`, { decision: "reject" });
    expect(badReject.status()).toBe(422);

    const ok = await deepa.post(`/approvals/${id}/decide`, { decision: "approve", comment: "Enjoy" });
    expect(ok.status(), await ok.text()).toBe(200);
    const after = await balance("CL");
    expect(after.available).toBe((before.available ?? 0) - 0.5);

    const view = await (await meera.get(`/requests/${id}`)).json();
    expect(view.data.status).toBe("APPROVED");
    expect(view.data.canCancel).toBe(true);

    const c = await (await meera.post(`/requests/${id}/cancel`, {})).json();
    expect(c.data.status).toBe("CANCELLED");
    expect((await balance("CL")).available).toBe(before.available);
  });

  test("withdraw a pending request", async () => {
    const r = await (await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, reason: "E2E withdraw" })).json();
    const w = await meera.post(`/requests/${r.data.id}/withdraw`, {});
    expect(w.status()).toBe(200);
    expect((await (await meera.get(`/requests/${r.data.id}`)).json()).data.status).toBe("WITHDRAWN");
  });

  test("overlapping leave is refused", async () => {
    const a = await (await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, reason: "E2E overlap A" })).json();
    const b = await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, reason: "E2E overlap B" });
    expect(b.status()).toBe(422);
    await meera.post(`/requests/${a.data.id}/withdraw`, {});
  });

  test("HR can decide when the manager hasn't", async () => {
    const r = await (await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, reason: "E2E HR decides" })).json();
    const d = await priya.post(`/approvals/${r.data.id}/decide`, { decision: "reject", comment: "Site audit that day" });
    expect(d.status(), await d.text()).toBe(200);
    expect((await (await meera.get(`/requests/${r.data.id}`)).json()).data.status).toBe("REJECTED");
  });

  test("an employee can't see or decide a colleague's leave", async () => {
    const r = await (await meera.post("/requests", { leaveTypeId: clId, from: freeDay, to: freeDay, reason: "E2E privacy" })).json();
    expect([403, 404]).toContain((await arjun.get(`/requests/${r.data.id}`)).status());
    expect((await arjun.post(`/approvals/${r.data.id}/decide`, { decision: "approve" })).status()).toBe(403);
    await meera.post(`/requests/${r.data.id}/withdraw`, {});
  });

  test("team calendar and who's off", async () => {
    const cal = await (await deepa.get("/calendar")).json();
    expect(cal.data.rows.length).toBeGreaterThan(0);
    const off = await deepa.get("/calendar?date=2026-12-17");
    expect(off.status()).toBe(200);
  });

  test("holidays list, optional holiday pick and remove", async () => {
    const h = await (await meera.get("/holidays")).json();
    expect(h.data.calendar).not.toBeNull();
    const open = (h.data.holidays as { id: string; optional: boolean; picked: boolean; pickOpen: boolean }[]).find((x) => x.optional && !x.picked && x.pickOpen);
    test.skip(!open || h.data.optional.left < 1, "No optional holiday left to pick this year");
    const p = await meera.post(`/holidays/${open!.id}/pick`);
    expect(p.status(), await p.text()).toBe(201);
    const u = await meera.del(`/holidays/${open!.id}/pick`);
    expect(u.status(), await u.text()).toBe(200);
  });

  test("comp-off: only for a weekly off or holiday", async () => {
    // A recent weekday is refused
    const weekday = new Date(Date.now() + 330 * 60000);
    while ([0, 6].includes(weekday.getUTCDay())) weekday.setUTCDate(weekday.getUTCDate() - 1);
    weekday.setUTCDate(weekday.getUTCDate() - 7);
    const r = await meera.post("/comp-off", { workedDate: weekday.toISOString().slice(0, 10), portion: "FULL" });
    expect(r.status()).toBe(422);
    const list = await meera.get("/comp-off");
    expect(list.status()).toBe(200);
  });

  test("ledger explains the balance", async () => {
    const l = await (await meera.get(`/ledger?leaveTypeId=${clId}`)).json();
    expect(l.data.length).toBeGreaterThan(0);
  });
});
