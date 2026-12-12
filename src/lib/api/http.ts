// JSON envelope, errors and the route wrapper for /api/v1.
// Success: { data, meta? }. Error: { error: { code, message, fields? } }.
// Every response carries Cache-Control: no-store. Stack traces never leave the server.
import "server-only";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { AuthError } from "@/lib/auth/session";
import type { ApiErrorCode } from "@/shared/schemas";

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode,
    message: string,
    public fields?: Record<string, string>,
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export const unauthenticated = () =>
  new ApiError(401, "unauthenticated", "You're signed out. Sign in again and retry.");
export const forbidden = () =>
  new ApiError(403, "forbidden", "You don't have access to this. Ask HR Admin if you need it.");
export const notFound = (what = "That record") => new ApiError(404, "not_found", `${what} wasn't found.`);

export function ok<T>(data: T, meta?: unknown, init?: { status?: number }) {
  const body = meta === undefined ? { data } : { data, meta };
  return Response.json(body, { status: init?.status ?? 200, headers: BASE_HEADERS });
}

export function errorResponse(e: ApiError) {
  const error: { code: ApiErrorCode; message: string; fields?: Record<string, string> } = { code: e.code, message: e.message };
  if (e.fields && Object.keys(e.fields).length) error.fields = e.fields;
  return Response.json({ error }, { status: e.status, headers: { ...BASE_HEADERS, ...e.headers } });
}

export function zodFields(err: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const k of issue.keys) fields[[...issue.path.map(String), k].join(".")] = "This field isn't accepted here.";
      continue;
    }
    const key = issue.path.length ? issue.path.map(String).join(".") : "_";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

function validationError(err: z.ZodError) {
  return new ApiError(422, "validation_failed", "Some details need fixing. Check the highlighted fields.", zodFields(err));
}

/** Parses the JSON body with a zod schema: 400 for malformed JSON, 422 for failed checks. */
export async function readBody<S extends z.ZodTypeAny>(req: Request, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 64 * 1024) throw new ApiError(400, "bad_request", "The request is too large.");
    raw = text ? JSON.parse(text) : {};
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, "bad_request", "The request body isn't valid JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

/** Parses the query string with a zod schema (422 on failure). */
export function readQuery<S extends z.ZodTypeAny>(req: NextRequest, schema: S): z.output<S> {
  const obj: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => {
    obj[k] = v;
  });
  const parsed = schema.safeParse(obj);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

type Handler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;

/** Wraps a route handler: maps known errors to the error envelope, hides the rest as 500. */
export function handler<P = Record<string, never>>(fn: Handler<P>): Handler<P> {
  return async (req, ctx) => {
    try {
      const res = await fn(req, ctx);
      res.headers.set("Cache-Control", "no-store");
      return res;
    } catch (e) {
      return toErrorResponse(e, req);
    }
  };
}

export function toErrorResponse(e: unknown, req?: NextRequest): Response {
  if (e instanceof ApiError) return errorResponse(e);
  if (e instanceof AuthError) return errorResponse(e.status === 401 ? unauthenticated() : forbidden());
  if (e instanceof z.ZodError) return errorResponse(validationError(e));
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2025") return errorResponse(notFound());
    if (e.code === "P2002") return errorResponse(new ApiError(409, "conflict", "That conflicts with an existing record."));
  }
  console.error(`[api] ${req?.method ?? ""} ${req?.nextUrl.pathname ?? ""} failed:`, e);
  return errorResponse(new ApiError(500, "internal", "Something went wrong on our side. Please try again."));
}
