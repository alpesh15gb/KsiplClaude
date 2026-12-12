"use server";

import * as devices from "@/lib/services/devices";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/devices", "/setup"];
type Input = Record<string, unknown>;

export async function saveConnectionAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.saveConnection(ctx, input), PATHS);
}
export async function regenerateWebhookLinkAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.regenerateWebhookLink(ctx, input), PATHS);
}
export async function setDeviceAttendanceAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.setDeviceAttendance(ctx, input), PATHS);
}
export async function mapLocationAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.mapLocationToBranch(ctx, input), PATHS);
}
export async function linkMachineIdAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.linkMachineId(ctx, input), [...PATHS, "/people"]);
}
export async function setupRelaySecretAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.setupRelaySecret(ctx, input), PATHS);
}
export async function setConnectionModeAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.setConnectionMode(ctx, input), PATHS);
}
export async function syncNowAction(input: Input) {
  return runOrgAction("devices.manage", (ctx) => devices.syncNow(ctx, input), [...PATHS, "/attendance"]);
}
