// Tiny typed client for the HRMS API v1. Uses the global fetch (React Native,
// browsers, Node 18+); no dependencies besides zod.
//
//   const api = createApiClient({ baseUrl: "https://hrms.example.in", getToken: () => SecureStore.getItemAsync("token") });
//   const { data } = await api.auth.login({ identifier, password, deviceName: "Pixel 8" });
//   const me = await api.me();
import type { z } from "zod";
import {
  ApiErrorSchema,
  ApprovalDecisionResponseSchema,
  ApprovalListResponseSchema,
  ChangePasswordResponseSchema,
  EmployeeDetailSchema,
  EmployeeListResponseSchema,
  HealthSchema,
  LoginResponseSchema,
  MastersSchema,
  MeResponseSchema,
  ModulesResponseSchema,
  OrgChartResponseSchema,
  OtpRequestResponseSchema,
  SessionInfoSchema,
  SignedOutSchema,
  TeamResponseSchema,
  type ApiErrorCode,
  type ApprovalCard,
  type ApprovalDecisionRequest,
  type ApprovalDecisionResponse,
  type ApprovalListMeta,
  type ApprovalListQuery,
  type ChangePasswordRequest,
  type ChangePasswordResponse,
  type EmployeeDetail,
  type EmployeeListQuery,
  type EmployeeSummary,
  type Health,
  type LoginRequest,
  type LoginResponse,
  type Masters,
  type MeResponse,
  type ModulesResponse,
  type OrgChartQuery,
  type OrgChartResponse,
  type OtpRequest,
  type OtpRequestResponse,
  type OtpVerify,
  type PageMeta,
  type ProfilePatch,
  type SessionInfo,
  type SignedOut,
  type TeamQuery,
  type TeamResponse,
} from "./schemas";

export class ApiClientError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode | "network_error" | "bad_response",
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export type ApiClientOptions = {
  /** e.g. "https://hrms.example.in" (no trailing /api/v1). */
  baseUrl: string;
  /** Returns the stored session token, or null when signed out. */
  getToken: () => string | null | undefined | Promise<string | null | undefined>;
  /** Sent as X-Device-Name; shows in "Signed-in devices". */
  deviceName?: string;
  /** Called on any 401 for an authenticated call (token expired or revoked). */
  onUnauthorized?: () => void;
  /** Validate responses against the zod schemas (handy in development). */
  validate?: boolean;
  fetch?: typeof fetch;
};

type Method = "GET" | "POST" | "PATCH" | "DELETE";

export function createApiClient(opts: ApiClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "") + "/api/v1";
  const doFetch = opts.fetch ?? fetch;

  async function call<T>(
    method: Method,
    path: string,
    schema: z.ZodType<T> | null,
    init: { body?: unknown; query?: Record<string, string | number | undefined>; auth?: boolean } = {},
  ): Promise<{ data: T; meta?: unknown }> {
    const auth = init.auth ?? true;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.deviceName) headers["X-Device-Name"] = opts.deviceName;
    if (auth) {
      const token = await opts.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    let url = base + path;
    if (init.query) {
      const qs = Object.entries(init.query)
        .filter(([, v]) => v !== undefined && v !== "")
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join("&");
      if (qs) url += `?${qs}`;
    }

    let res: Response;
    try {
      res = await doFetch(url, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    } catch {
      throw new ApiClientError(0, "network_error", "Can't reach the server. Check your internet connection and try again.");
    }

    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // empty or non-JSON body
    }

    if (!res.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      if (res.status === 401 && auth) opts.onUnauthorized?.();
      if (parsed.success) {
        const e = parsed.data.error;
        throw new ApiClientError(res.status, e.code, e.message, e.fields);
      }
      throw new ApiClientError(res.status, "bad_response", "Something went wrong. Please try again.");
    }

    const body = json as { data?: unknown; meta?: unknown } | null;
    if (!body || !("data" in body)) throw new ApiClientError(res.status, "bad_response", "The server sent an unexpected reply.");
    if (opts.validate && schema) {
      const parsed = schema.safeParse(body.data);
      if (!parsed.success) throw new ApiClientError(res.status, "bad_response", `Response for ${path} didn't match the contract.`);
      return { data: parsed.data, meta: body.meta };
    }
    return { data: body.data as T, meta: body.meta };
  }

  const one = async <T>(p: Promise<{ data: T }>) => (await p).data;

  return {
    health: (): Promise<Health> => fetchHealth(opts.baseUrl, doFetch, opts.validate ? HealthSchema : null),

    auth: {
      login: (body: LoginRequest): Promise<LoginResponse> =>
        one(call("POST", "/auth/login", LoginResponseSchema, { body, auth: false })),
      requestOtp: (body: OtpRequest): Promise<OtpRequestResponse> =>
        one(call("POST", "/auth/otp/request", OtpRequestResponseSchema, { body, auth: false })),
      verifyOtp: (body: OtpVerify): Promise<LoginResponse> =>
        one(call("POST", "/auth/otp/verify", LoginResponseSchema, { body, auth: false })),
      logout: (): Promise<SignedOut> => one(call("POST", "/auth/logout", SignedOutSchema)),
      sessions: (): Promise<SessionInfo[]> => one(call("GET", "/auth/sessions", SessionInfoSchema.array())),
      revokeSession: (id: string): Promise<SignedOut> =>
        one(call("DELETE", `/auth/sessions/${encodeURIComponent(id)}`, SignedOutSchema)),
      /** Changes my password and signs out every other device (this token keeps working). */
      changePassword: (body: ChangePasswordRequest): Promise<ChangePasswordResponse> =>
        one(call("POST", "/auth/password", ChangePasswordResponseSchema, { body })),
    },

    me: (): Promise<MeResponse> => one(call("GET", "/me", MeResponseSchema)),
    profile: (): Promise<EmployeeDetail> => one(call("GET", "/me/profile", EmployeeDetailSchema)),
    updateProfile: (patch: ProfilePatch): Promise<EmployeeDetail> =>
      one(call("PATCH", "/me/profile", EmployeeDetailSchema, { body: patch })),

    employees: async (query: EmployeeListQuery = {}): Promise<{ items: EmployeeSummary[]; meta: PageMeta }> => {
      const r = await call("GET", "/employees", EmployeeListResponseSchema.shape.data, { query: query as Record<string, string> });
      return { items: r.data, meta: r.meta as PageMeta };
    },
    employee: (id: string): Promise<EmployeeDetail> =>
      one(call("GET", `/employees/${encodeURIComponent(id)}`, EmployeeDetailSchema)),
    /** My team, 50 per page. scope "direct" (default) or "all" (everyone below me; MD/HR: everyone). */
    team: (query: TeamQuery = {}): Promise<TeamResponse> =>
      one(call("GET", "/team", TeamResponseSchema, { query: query as Record<string, string | number | undefined> })),
    /** Reporting view is cut at 3 levels by default; expand a node with { rootId, depth: 2 }. */
    orgChart: (view: "reporting" | "department" = "reporting", opts: Omit<OrgChartQuery, "view"> = {}): Promise<OrgChartResponse> =>
      one(call("GET", "/org-chart", OrgChartResponseSchema, { query: { view, rootId: opts.rootId, depth: opts.depth as "all" | number | undefined } })),
    approvals: async (query: ApprovalListQuery = {}): Promise<{ items: ApprovalCard[]; meta: ApprovalListMeta }> => {
      const r = await call("GET", "/approvals", ApprovalListResponseSchema.shape.data, { query: query as Record<string, string | number | undefined> });
      return { items: r.data, meta: r.meta as ApprovalListMeta };
    },
    decideApproval: (id: string, body: ApprovalDecisionRequest): Promise<ApprovalDecisionResponse> =>
      one(call("POST", `/approvals/${encodeURIComponent(id)}/decision`, ApprovalDecisionResponseSchema, { body })),
    masters: (): Promise<Masters> => one(call("GET", "/masters", MastersSchema)),
    modules: (): Promise<ModulesResponse> => one(call("GET", "/modules", ModulesResponseSchema)),
  };
}

async function fetchHealth(baseUrl: string, doFetch: typeof fetch, schema: z.ZodType<Health> | null): Promise<Health> {
  let res: Response;
  try {
    res = await doFetch(baseUrl.replace(/\/+$/, "") + "/api/health", { headers: { Accept: "application/json" } });
  } catch {
    throw new ApiClientError(0, "network_error", "Can't reach the server. Check your internet connection and try again.");
  }
  if (!res.ok) throw new ApiClientError(res.status, "bad_response", "The server isn't ready. Try again in a minute.");
  const json = (await res.json()) as Health;
  return schema ? schema.parse(json) : json;
}

export type ApiClient = ReturnType<typeof createApiClient>;
