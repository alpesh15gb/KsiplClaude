import { loginWithPassword } from "@/lib/auth/service";
import { handler, ok, readBody } from "@/lib/api/http";
import { apiMeta, clientIp } from "@/lib/api/auth";
import { enforce, MINUTE } from "@/lib/api/rate-limit";
import { completeLogin } from "@/lib/api/login";
import { LoginRequestSchema } from "@/shared/schemas";

// POST /api/v1/auth/login { identifier, password, deviceName? }
export const POST = handler(async (req) => {
  const ip = clientIp(req) ?? "direct";
  enforce([{ key: `login:ip:${ip}`, limit: 20, windowMs: MINUTE }]);
  const body = await readBody(req, LoginRequestSchema);
  enforce([{ key: `login:id:${ip}:${body.identifier.toLowerCase()}`, limit: 10, windowMs: MINUTE }]);
  const result = await loginWithPassword(body.identifier, body.password, apiMeta(req, body.deviceName));
  return ok(await completeLogin(result));
});
