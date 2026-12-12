import { expect, type APIRequestContext } from "@playwright/test";

export const PASSWORD = process.env.E2E_PASSWORD ?? "Demo@1234";
export const who = {
  meera: "meera.shah@shreeinfra.in", // employee under Deepa
  arjun: "arjun.deshmukh@shreeinfra.in", // employee under Deepa
  deepa: "deepa.iyer@shreeinfra.in", // supervisor
  ravi: "ravi.kumar@shreeinfra.in", // QS head, Deepa's manager
  anil: "anil.mehta@shreeinfra.in", // MD
  priya: "priya.nair@shreeinfra.in", // HR admin
};

export async function token(request: APIRequestContext, email: string) {
  const r = await request.post("/api/v1/auth/login", { data: { identifier: email, password: PASSWORD } });
  expect(r.status(), await r.text()).toBe(200);
  const j = await r.json();
  return (j.data.token ?? j.data.accessToken) as string;
}

export function api(request: APIRequestContext, tok: string) {
  const headers = { Authorization: `Bearer ${tok}` };
  return {
    get: (p: string) => request.get(`/api/v1/leave${p}`, { headers }),
    post: (p: string, data: unknown = {}) => request.post(`/api/v1/leave${p}`, { headers, data }),
    del: (p: string) => request.delete(`/api/v1/leave${p}`, { headers }),
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Next weekday (Mon–Fri) at least `n` days ahead that isn't in `avoid`. */
export function workday(n: number, avoid: string[] = []) {
  const d = new Date(Date.now() + 330 * 60000);
  d.setUTCDate(d.getUTCDate() + n);
  while ([0, 6].includes(d.getUTCDay()) || avoid.includes(iso(d))) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}
