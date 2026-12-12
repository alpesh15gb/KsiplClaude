// Bearer-token auth for /api/v1. The API accepts ONLY `Authorization: Bearer
// <token>` (never the web cookie), so a browser page can't make v1 calls with
// a signed-in user's cookie.
import "server-only";
import type { NextRequest } from "next/server";
import { buildContext, type AppContext } from "@/lib/auth/session";
import type { RequestMeta } from "@/lib/auth/service";
import { canAny, type Permission } from "@/lib/rbac";
import { forbidden, handler, unauthenticated } from "./http";

export function bearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth || !/^bearer\s+/i.test(auth)) return null;
  const token = auth.replace(/^bearer\s+/i, "").trim();
  // Tokens are 43-char base64url; reject junk early without a DB lookup.
  return /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : null;
}

/** Caller IP from the proxy headers, or null when there are none (direct local calls). */
export function clientIp(req: Request): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
}

/** Request metadata for sessions and audit; channel is always API here. */
export function apiMeta(req: Request, deviceName?: string | null): RequestMeta {
  const fromHeader = req.headers.get("x-device-name")?.trim();
  return {
    channel: "API",
    userAgent: req.headers.get("user-agent") ?? undefined,
    ip: clientIp(req) ?? undefined,
    deviceName: (deviceName?.trim() || fromHeader || undefined)?.slice(0, 100),
  };
}

export type ApiAuth = { ctx: AppContext; token: string };

/** Signed-in context from the bearer token; throws 401 / 403 as ApiError. */
export async function requireApiAuth(req: Request, permission?: Permission | Permission[]): Promise<ApiAuth> {
  const token = bearerToken(req);
  if (!token) throw unauthenticated();
  const ctx = await buildContext(token);
  if (!ctx) throw unauthenticated();
  if (permission) {
    const list = Array.isArray(permission) ? permission : [permission];
    if (!canAny(ctx.roles, list)) throw forbidden();
  }
  return { ctx, token };
}

type AuthedHandler<P> = (req: NextRequest, auth: ApiAuth & { params: P }) => Promise<Response>;

/** Route wrapper: bearer auth (+ optional permission, any-of) and the error envelope. */
export function authed<P = Record<string, never>>(permission: Permission | Permission[] | null, fn: AuthedHandler<P>) {
  return handler<P>(async (req, { params }) => {
    const auth = await requireApiAuth(req, permission ?? undefined);
    return fn(req, { ...auth, params: await params });
  });
}
