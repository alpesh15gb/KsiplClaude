import { ok } from "@/lib/api/http";
import { MODULE_DEFS } from "@/lib/modules";
import { API_VERSION } from "@/shared/schemas";

// GET /api/v1: version info and the endpoint list. Everything else needs a
// bearer token (see docs/api-v1.md). Modules add theirs in src/lib/modules.
const CORE_ENDPOINTS = [
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/otp/request",
  "POST /api/v1/auth/otp/verify",
  "POST /api/v1/auth/logout",
  "POST /api/v1/auth/password",
  "GET /api/v1/auth/sessions",
  "DELETE /api/v1/auth/sessions/:id",
  "GET /api/v1/me",
  "PATCH /api/v1/me/profile",
  "GET /api/v1/me/shift",
  "GET /api/v1/employees",
  "GET /api/v1/employees/:id",
  "GET /api/v1/team?scope=direct|all",
  "GET /api/v1/org-chart?rootId=&depth=",
  "GET /api/v1/masters",
  "GET /api/v1/modules",
  "GET /api/v1/shifts",
  "GET /api/v1/approvals",
  "POST /api/v1/approvals/:id/decision",
  "POST /api/v1/approvals/:id/step-in",
  "POST /api/v1/approvals/:id/pass",
  "POST /api/v1/me/push-token",
  "DELETE /api/v1/me/push-token",
  "GET /api/v1/attendance/punch-settings",
  "POST /api/v1/attendance/mobile-punch",
];

export function GET() {
  return ok({
    name: "HRMS API",
    api: "v1",
    version: API_VERSION,
    docs: "docs/api-v1.md",
    endpoints: [...CORE_ENDPOINTS, ...MODULE_DEFS.flatMap((m) => m.endpoints ?? [])],
  });
}
