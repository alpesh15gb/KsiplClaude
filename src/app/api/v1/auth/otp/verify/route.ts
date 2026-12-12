import { verifyOtp } from "@/lib/auth/service";
import { normalizePhone } from "@/lib/auth/identifier";
import { handler, ok, readBody } from "@/lib/api/http";
import { apiMeta, clientIp } from "@/lib/api/auth";
import { enforce, MINUTE } from "@/lib/api/rate-limit";
import { completeLogin } from "@/lib/api/login";
import { OtpVerifySchema } from "@/shared/schemas";

// POST /api/v1/auth/otp/verify { phone, code, deviceName? } -> same payload as login
export const POST = handler(async (req) => {
  const ip = clientIp(req) ?? "direct";
  enforce([{ key: `otp-verify:ip:${ip}`, limit: 20, windowMs: MINUTE }]);
  const body = await readBody(req, OtpVerifySchema);
  enforce([{ key: `otp-verify:id:${ip}:${normalizePhone(body.phone) ?? body.phone}`, limit: 10, windowMs: MINUTE }]);
  const result = await verifyOtp(body.phone, body.code, apiMeta(req, body.deviceName));
  return ok(await completeLogin(result));
});
