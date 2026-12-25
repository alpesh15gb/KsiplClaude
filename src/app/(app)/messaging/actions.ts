"use server";

import * as messaging from "@/lib/services/messaging";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/messaging"];

export async function saveMessagingAction(input: Record<string, unknown>) {
  return runOrgAction("settings.manage", (ctx) => messaging.saveMessagingSettings(ctx, input), PATHS);
}

export async function sendTestMessageAction(input: { channel: string; mobile: string }) {
  return runOrgAction("settings.manage", (ctx) => messaging.sendTestMessage(ctx, input), PATHS);
}
