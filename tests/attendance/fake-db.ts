// A tiny in-memory stand-in for the Prisma client, enough for the attendance services under test. The test
// database has no schema in this checkout (no migrations folder), so these tests run without Postgres.
// Supports: findMany / findFirst / findUnique / findFirstOrThrow / findUniqueOrThrow / count with a simple
// `where` (equality on scalars, {in}, {not}, {gte,lte,lt,gt}, AND/OR, nested relation filters are ignored),
// create / createMany / update / updateMany / upsert / delete / deleteMany, $transaction (callback or array).
type Row = Record<string, unknown>;
type Where = Record<string, unknown> | undefined;

let idSeq = 0;
const newId = (model: string) => `${model}_${++idSeq}`;

const cmp = (a: unknown, b: unknown) => {
  const x = a instanceof Date ? a.getTime() : a;
  const y = b instanceof Date ? b.getTime() : b;
  return (x as number) < (y as number) ? -1 : (x as number) > (y as number) ? 1 : 0;
};
const eq = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? cmp(a, b) === 0 && a != null && b != null : a === b);

function matchField(value: unknown, cond: unknown): boolean {
  if (cond === undefined) return true;
  if (cond === null || typeof cond !== "object" || cond instanceof Date) return eq(value, cond) || (cond === null && value == null);
  const c = cond as Record<string, unknown>;
  const ops = ["in", "notIn", "not", "gte", "gt", "lte", "lt", "equals", "contains", "has"];
  if (!Object.keys(c).some((k) => ops.includes(k))) return true; // relation filter: not modelled
  if ("equals" in c && !eq(value, c.equals)) return false;
  if ("in" in c && !(c.in as unknown[]).some((x) => eq(value, x))) return false;
  if ("notIn" in c && (c.notIn as unknown[]).some((x) => eq(value, x))) return false;
  if ("not" in c && (c.not === null ? value == null : typeof c.not === "object" && c.not && !(c.not instanceof Date) ? matchField(value, c.not) : eq(value, c.not))) return false;
  if ("gte" in c && (value == null || cmp(value, c.gte) < 0)) return false;
  if ("gt" in c && (value == null || cmp(value, c.gt) <= 0)) return false;
  if ("lte" in c && (value == null || cmp(value, c.lte) > 0)) return false;
  if ("lt" in c && (value == null || cmp(value, c.lt) >= 0)) return false;
  if ("has" in c && !(Array.isArray(value) && value.includes(c.has))) return false;
  return true;
}

export function matches(row: Row, where: Where): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (k === "AND") { if (!(v as Where[]).every((w) => matches(row, w))) return false; continue; }
    if (k === "OR") { if (!(v as Where[]).some((w) => matches(row, w))) return false; continue; }
    if (k === "NOT") { const list = Array.isArray(v) ? v : [v]; if (list.some((w) => matches(row, w as Where))) return false; continue; }
    // Compound unique keys like tenantId_dedupeKey: { tenantId, dedupeKey }
    if (k.includes("_") && v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && !(k in row)) {
      if (!matches(row, v as Where)) return false;
      continue;
    }
    if (!(k in row) && v && typeof v === "object" && !(v instanceof Date)) continue; // relation filter
    if (!matchField(row[k], v)) return false;
  }
  return true;
}

function pick(row: Row, select?: Record<string, unknown>) {
  if (!select) return { ...row };
  const out: Row = {};
  for (const [k, v] of Object.entries(select)) if (v) out[k] = row[k];
  return out;
}

export type FakeDb = Record<string, unknown> & { tables: Record<string, Row[]> };

/** Unique keys honoured by createMany({ skipDuplicates }) (the rest of the models append blindly). */
const UNIQUE: Record<string, string[]> = { attendanceRecomputeJob: ["tenantId", "employeeId", "attendanceDate"] };

function sortRows(rows: Row[], orderBy: unknown): Row[] {
  const list = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []) as Record<string, unknown>[];
  if (!list.length) return rows;
  return [...rows].sort((a, b) => {
    for (const o of list) {
      const [k, dir] = Object.entries(o)[0] ?? [];
      if (!k || typeof dir !== "string") continue;
      const c = cmp(a[k], b[k]);
      if (c) return dir === "desc" ? -c : c;
    }
    return 0;
  });
}

export function createFakeDb(seed: Record<string, Row[]> = {}, defaults: Record<string, Row> = {}): FakeDb {
  const tables: Record<string, Row[]> = {};
  for (const [k, rows] of Object.entries(seed)) tables[k] = rows.map((r) => ({ ...r }));
  const table = (m: string) => (tables[m] ??= []);
  const withDefaults = (m: string, data: Row): Row => ({ id: newId(m), createdAt: new Date(), ...defaults[m], ...data });

  const model = (m: string) => ({
    findMany: async (a: { where?: Where; select?: Record<string, unknown>; take?: number; orderBy?: unknown } = {}) =>
      sortRows(table(m).filter((r) => matches(r, a.where)), a.orderBy).slice(0, a.take ?? Infinity).map((r) => pick(r, a.select)),
    findFirst: async (a: { where?: Where; select?: Record<string, unknown>; orderBy?: unknown } = {}) => {
      const r = sortRows(table(m).filter((x) => matches(x, a.where)), a.orderBy)[0];
      return r ? pick(r, a.select) : null;
    },
    findUnique: async (a: { where?: Where; select?: Record<string, unknown> }) => {
      const r = table(m).find((x) => matches(x, a.where));
      return r ? pick(r, a.select) : null;
    },
    findFirstOrThrow: async (a: { where?: Where; select?: Record<string, unknown> }) => {
      const r = table(m).find((x) => matches(x, a.where));
      if (!r) throw new Error(`${m} not found`);
      return pick(r, a.select);
    },
    findUniqueOrThrow: async (a: { where?: Where; select?: Record<string, unknown> }) => {
      const r = table(m).find((x) => matches(x, a.where));
      if (!r) throw new Error(`${m} not found`);
      return pick(r, a.select);
    },
    count: async (a: { where?: Where } = {}) => table(m).filter((r) => matches(r, a.where)).length,
    create: async (a: { data: Row; select?: Record<string, unknown> }) => {
      const row = withDefaults(m, a.data);
      table(m).push(row);
      return pick(row, a.select);
    },
    createMany: async (a: { data: Row[]; skipDuplicates?: boolean }) => {
      const key = a.skipDuplicates ? UNIQUE[m] : undefined;
      let n = 0;
      for (const d of a.data) {
        if (key && table(m).some((r) => key.every((k) => eq(r[k], d[k])))) continue;
        table(m).push(withDefaults(m, d));
        n++;
      }
      return { count: n };
    },
    update: async (a: { where: Where; data: Row }) => {
      const r = table(m).find((x) => matches(x, a.where));
      if (!r) throw new Error(`${m} not found for update`);
      Object.assign(r, a.data);
      return { ...r };
    },
    updateMany: async (a: { where?: Where; data: Row }) => {
      const rows = table(m).filter((x) => matches(x, a.where));
      for (const r of rows) Object.assign(r, a.data);
      return { count: rows.length };
    },
    upsert: async (a: { where: Where; create: Row; update: Row }) => {
      const r = table(m).find((x) => matches(x, a.where));
      if (r) return Object.assign(r, a.update);
      const row = withDefaults(m, a.create);
      table(m).push(row);
      return row;
    },
    delete: async (a: { where: Where }) => {
      const i = table(m).findIndex((x) => matches(x, a.where));
      return i >= 0 ? table(m).splice(i, 1)[0] : null;
    },
    deleteMany: async (a: { where?: Where } = {}) => {
      const keep = table(m).filter((x) => !matches(x, a.where));
      const n = table(m).length - keep.length;
      tables[m] = keep;
      return { count: n };
    },
    groupBy: async () => [],
  });

  const models = new Map<string, ReturnType<typeof model>>();
  const db: FakeDb = new Proxy({ tables } as FakeDb, {
    get(target, prop: string) {
      if (prop === "tables") return tables;
      if (prop === "then") return undefined;
      if (prop === "$transaction") {
        return async (arg: unknown) => (typeof arg === "function" ? (arg as (tx: unknown) => unknown)(db) : Promise.all(arg as Promise<unknown>[]));
      }
      if (prop.startsWith("$")) return async () => [];
      if (!models.has(prop)) models.set(prop, model(prop));
      return models.get(prop);
    },
  });
  return db;
}
