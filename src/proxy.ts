import { NextResponse, type NextRequest } from "next/server";

// Optimistic check only: no cookie -> send to /login. Real checks (session
// validity, role permissions) happen on the server in requireContext() /
// requirePermission().
// /api/v1 uses Bearer tokens (checked in each route); /api/integrations are device webhooks with their own secret.
const PUBLIC = ["/login", "/get-started", "/api/health", "/api/webhooks", "/api/v1", "/api/integrations", "/manifest.webmanifest", "/apple-icon"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();
  if (!request.cookies.has("hrms_session")) {
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
