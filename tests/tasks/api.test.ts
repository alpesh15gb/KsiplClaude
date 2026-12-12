// Tasks API v1: route handlers called directly with a Bearer token, the way the
// mobile app calls them. Uses its own tenant and deletes only that tenant's rows
// afterwards (other test files may run against the same database).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createSession } from "@/lib/auth/service";
import { istDateKey } from "@/lib/services/tasks/core";
import { POST as createTask } from "@/app/api/v1/tasks/route";
import { GET as getMine } from "@/app/api/v1/tasks/mine/route";
import { GET as getTask } from "@/app/api/v1/tasks/[id]/route";
import { POST as postStatus } from "@/app/api/v1/tasks/[id]/status/route";
import { GET as getBoard } from "@/app/api/v1/tasks/board/route";
import {
  CreateTaskResponseSchema,
  MyTasksResponseSchema,
  TaskBoardResponseSchema,
  TaskDetailSchema,
  TaskMutationResponseSchema,
} from "@/shared/tasks";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const BASE = "http://localhost/api/v1/tasks";
const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let t: TestTenant;
let managerToken = "";
let reportToken = "";
let reportEmployeeId = "";
let taskId = "";

function req(path: string, token: string, init: { method?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const noParams = { params: Promise.resolve({}) } as { params: Promise<Record<string, never>> };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function json(res: Response) {
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Deletes every row of this test's tenant: children before parents (FK order). */
async function deleteTenantRows(tenantId: string) {
  await prisma.session.deleteMany({ where: { user: { tenantId } } });
  const tables = (
    await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'tenantId'`
  ).map((r) => r.table_name);
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'public' AND c.relname <> p.relname`;
  // Depth-first: a table is deleted only after every table that points at it.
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
  for (const table of order) {
    await prisma.$executeRawUnsafe(`DELETE FROM "public"."${table.replace(/"/g, '""')}" WHERE "tenantId" = $1`, tenantId);
  }
  await prisma.tenant.delete({ where: { id: tenantId } });
}

beforeAll(async () => {
  t = await createTenant(`Tasks API Test ${uniq}`);
  const manager = await createUser(t, { name: "Meera Manager", email: `mgr-${uniq}@example.test`, withEmployee: true });
  const report = await createUser(t, {
    name: "Ravi Report",
    email: `rep-${uniq}@example.test`,
    withEmployee: true,
    managerId: manager.employeeId,
  });
  reportEmployeeId = report.employeeId!;
  managerToken = (await createSession(manager, { channel: "API" })).token;
  reportToken = (await createSession(report, { channel: "API" })).token;
});

afterAll(async () => {
  if (t) await deleteTenantRows(t.tenant.id);
});

describe("tasks API v1", () => {
  it("rejects a request without a token", async () => {
    const res = await getMine(new NextRequest(`${BASE}/mine`), noParams);
    expect(res.status).toBe(401);
  });

  it("lets a manager assign a task to a direct report", async () => {
    const res = await createTask(
      req("", managerToken, {
        method: "POST",
        body: {
          title: "Check cement stock at site store",
          assigneeIds: [reportEmployeeId],
          due: { chip: "PICK", date: istDateKey(new Date()), time: "23:59" },
          priority: "HIGH",
          checklist: ["Count bags", "Note damaged bags"],
          force: true,
        },
      }),
      noParams,
    );
    const body = await json(res);
    expect(res.status, JSON.stringify(body)).toBe(201);
    const data = CreateTaskResponseSchema.parse(body.data);
    expect(data.created).toBe(true);
    expect(data.taskIds).toHaveLength(1);
    taskId = data.taskIds[0];
  });

  it("returns 422 with field errors for an invalid task", async () => {
    const res = await createTask(req("", managerToken, { method: "POST", body: { title: "x", assigneeIds: [] } }), noParams);
    const body = await json(res);
    expect(res.status).toBe(422);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.fields).toHaveProperty("title");
  });

  it("shows the task in the report's My tasks", async () => {
    const res = await getMine(req("/mine", reportToken), noParams);
    const body = await json(res);
    expect(res.status, JSON.stringify(body)).toBe(200);
    const data = MyTasksResponseSchema.parse(body.data);
    const all = [...data.new, ...data.today, ...data.upcoming];
    const item = all.find((x) => x.id === taskId);
    expect(item).toBeDefined();
    expect(item!.title).toBe("Check cement stock at site store");
  });

  it("returns the task detail to the assignee", async () => {
    const res = await getTask(req(`/${taskId}`, reportToken), idParams(taskId));
    const body = await json(res);
    expect(res.status, JSON.stringify(body)).toBe(200);
    const data = TaskDetailSchema.parse(body.data);
    expect(data.checklist).toHaveLength(2);
    expect(data.access.isAssignee).toBe(true);
  });

  it("lets the report mark the task done", async () => {
    const res = await postStatus(req(`/${taskId}/status`, reportToken, { method: "POST", body: { to: "DONE" } }), idParams(taskId));
    const body = await json(res);
    expect(res.status, JSON.stringify(body)).toBe(200);
    const data = TaskMutationResponseSchema.parse(body.data);
    expect(data.task.id).toBe(taskId);
    expect(data.task.status).toBe("DONE");
  });

  it("returns 404 for a task id that doesn't exist", async () => {
    const res = await postStatus(req(`/nope/status`, reportToken, { method: "POST", body: { to: "DONE" } }), idParams("nope"));
    expect(res.status).toBe(404);
  });

  it("shows the done task on the manager's board", async () => {
    const res = await getBoard(req("/board?period=today", managerToken), noParams);
    const body = await json(res);
    expect(res.status, JSON.stringify(body)).toBe(200);
    const data = TaskBoardResponseSchema.parse(body.data);
    const row = data.people.find((p) => p.person.id === reportEmployeeId);
    expect(row).toBeDefined();
    expect(row!.metrics.done).toBeGreaterThanOrEqual(1);
    expect(data.total.done).toBeGreaterThanOrEqual(1);
    expect(body.meta).toMatchObject({ page: 1 });
  });

  it("doesn't let a report open the team board", async () => {
    const res = await getBoard(req("/board", reportToken), noParams);
    expect(res.status).toBe(403);
  });
});
