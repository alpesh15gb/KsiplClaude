// Message providers: number handling and the webhook signature.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EXPO_TOKEN, maskMobile, signWebhook, toE164India } from "@/lib/messaging/providers";
import { isTextAlertKind } from "@/lib/services/messaging";

describe("message providers", () => {
  it("turns Indian mobiles into 91XXXXXXXXXX and refuses anything else", () => {
    expect(toE164India("98765 43210")).toBe("919876543210");
    expect(toE164India("+91-98765-43210")).toBe("919876543210");
    expect(toE164India("919876543210")).toBe("919876543210");
    expect(toE164India("12345")).toBeNull();
    expect(toE164India("5876543210")).toBeNull();
  });
  it("masks a number for the delivery log", () => {
    expect(maskMobile("9876543210")).toBe("98******10");
    expect(maskMobile("12")).toBe("******");
  });
  it("signs the webhook body with HMAC-SHA256", () => {
    const raw = JSON.stringify({ to: "919876543210", text: "hi" });
    expect(signWebhook("s3cret", raw)).toBe(createHmac("sha256", "s3cret").update(raw).digest("hex"));
  });
  it("knows a phone app push token", () => {
    expect(EXPO_TOKEN.test("ExponentPushToken[abcdEFGH1234_-xyz]")).toBe(true);
    expect(EXPO_TOKEN.test("not-a-token")).toBe(false);
  });
  it("sends only approval alerts by SMS and WhatsApp", () => {
    expect(isTextAlertKind("approval.waiting")).toBe(true);
    expect(isTextAlertKind("task.assigned")).toBe(false);
  });
});
