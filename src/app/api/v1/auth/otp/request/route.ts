import { requestOtp } from "@/lib/auth/service";
import { normalizePhone } from "@/lib/auth/identifier";
import { ApiError, handler, ok, readBody } from "@/lib/api/http";
import { clientIp } from "@/lib/api/auth";
import { enforce, MINUTE } from "@/lib/api/rate-limit";
import { loginFailure } from "@/lib/api/login";
import { OtpRequestSchema, type OtpRequestResponse } from "@/shared/schemas";

// POST /api/v1/auth/otp/request { phone }
// Always answers { sent: true } for a valid number, so it can't be used to find accounts.
// 503 not_configured when the company hasn't set up SMS in Settings > Messages.
export const POST = handler(async (req) => {
  const ip = clientIp(req) ?? "direct";
  enforce([{ key: `otp-req:ip:${ip}`, limit: 10, windowMs: MINUTE }]);
  const body = await readBody(req, OtpRequestSchema);
  enforce([{ key: `otp-req:id:${ip}:${normalizePhone(body.phone) ?? body.phone}`, limit: 3, windowMs: MINUTE }]);
  const r = await requestOtp(body.phone);
  if (!r.ok && r.notSetUp) throw new ApiError(503, "not_configured", r.error);
  if (!r.ok) throw loginFailure(r.error);
  const data: OtpRequestResponse = { sent: true };
  if (r.devCode && process.env.OTP_DEV_ECHO === "true" && process.env.NODE_ENV !== "production") data.devCode = r.devCode;
  return ok(data);
});
