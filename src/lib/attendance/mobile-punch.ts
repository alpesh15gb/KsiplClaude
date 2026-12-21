// Phone punch (selfie + GPS), spec 5.4 and attendance-integration Part B 1.6.
//
// Decision, in order:
//  1. Effective attendance source = employee override, else the branch. MOBILE or BOTH is
//     needed, else 403 "Phone punching is not switched on for you".
//  2. Allowed locations = the employee's assigned punch locations valid today
//     (EmployeePunchLocation), else their branch's active geofences.
//  3. Inside any of them (haversine, up to 50 m GPS error forgiven) -> stored, auto-approved.
//  4. Outside: the branch says Refuse and the person has no assigned locations -> 422, nothing
//     stored. Otherwise stored with OUTSIDE_GEOFENCE and an ApprovalRequest (module
//     attendance, MOBILE_PUNCH_OUTSIDE) with step 1 for the reporting manager and each HR Admin.
// Every stored punch is one RawPunch (source MOBILE, idempotent on clientMutationId) plus one
// MobilePunchDetail, and the day is queued for recompute.
//
// The attendance engine package can call recordMobilePunch() as is, or replace it (see engine.ts).
import "server-only";
import { createHash } from "node:crypto";
import { Prisma, type AttendanceSource } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import type { MobilePunchRequest, MobilePunchResult, PunchSettings, PunchStatus, TodayPunch } from "@/shared/attendance";
import { checkFences, dateOnly, formatDistance, formatWallClock, istDate, istWallClock, type Fence } from "./geo";
import { allowsPhone, effectiveSource } from "./labels";
import { getAttendanceSettings } from "@/lib/services/attendance/settings";
import { raiseAlert } from "@/lib/services/attendance/alerts";
import { enqueueRecompute } from "./recompute";
import { SelfieError, checkSelfieForPunch, linkSelfie } from "@/lib/services/attendance/selfies";
import { clockCheck, suspectChecks } from "./punch-checks";

export class PunchError extends Error {
  constructor(
    public status: 403 | 404 | 409 | 422,
    public code: "forbidden" | "no_employee" | "outside_geofence" | "selfie_required" | "invalid_punch_time" | "conflict" | "mock_location",
    message: string,
  ) {
    super(message);
  }
}

const DAY_MS = 24 * 3600 * 1000;
const FUTURE_SLACK_MS = 2 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const mobileDedupeKey = (tenantId: string, clientMutationId: string) =>
  createHash("sha256").update(`${tenantId}|MOBILE|${clientMutationId}`).digest("hex");

/** "2026-12-10T09:42:00" from a wall-clock Date. */
const localIso = (d: Date) => d.toISOString().slice(0, 19);

type PunchFence = Fence & { origin: "ASSIGNED" | "BRANCH" };

/** Everything the decision needs for one employee on one IST date. */
export async function loadPunchContext(tenantId: string, employeeId: string, day: string) {
  const date = dateOnly(day);
  const emp = await prisma.employee.findFirst({
    where: { id: employeeId, tenantId },
    select: {
      id: true,
      fullName: true,
      status: true,
      attendanceSource: true,
      reportingManagerId: true,
      branchId: true,
      branch: { select: { id: true, name: true, attendanceSource: true, geofenceOutside: true, selfieRequired: true } },
    },
  });
  if (!emp) return null;
  const [assigned, branchFences, tenant] = await Promise.all([
    prisma.employeePunchLocation.findMany({
      where: { tenantId, employeeId, validFrom: { lte: date }, OR: [{ validTo: null }, { validTo: { gte: date } }], geofence: { isActive: true } },
      select: { geofence: { select: { id: true, name: true, lat: true, lng: true, radiusM: true } } },
    }),
    emp.branchId
      ? prisma.geofence.findMany({ where: { tenantId, branchId: emp.branchId, isActive: true }, select: { id: true, name: true, lat: true, lng: true, radiusM: true } })
      : Promise.resolve([]),
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { outsidePunchApproval: true } }),
  ]);
  const num = (f: { id: string; name: string; lat: Prisma.Decimal; lng: Prisma.Decimal; radiusM: number }, origin: PunchFence["origin"]): PunchFence => ({
    id: f.id,
    name: f.name,
    lat: Number(f.lat),
    lng: Number(f.lng),
    radiusM: f.radiusM,
    origin,
  });
  const assignedFences = [...new Map(assigned.map((a) => [a.geofence.id, num(a.geofence, "ASSIGNED")])).values()];
  const fences = assignedFences.length ? assignedFences : branchFences.map((f) => num(f, "BRANCH"));
  const source = effectiveSource(emp.attendanceSource as AttendanceSource | null, emp.branch?.attendanceSource ?? null);
  const sourceFrom: PunchSettings["sourceFrom"] = emp.attendanceSource ? "EMPLOYEE" : emp.branch ? "BRANCH" : "DEFAULT";
  const hasAssigned = assignedFences.length > 0;
  // Assigned locations always go for approval when missed (owner decision); otherwise the branch decides.
  const refuseOutside = !hasAssigned && (emp.branch?.geofenceOutside ?? "BLOCK") === "BLOCK";
  return {
    emp,
    source,
    sourceFrom,
    fences,
    hasAssigned,
    refuseOutside,
    selfieRequired: emp.branch?.selfieRequired ?? true,
    approvalMode: tenant.outsidePunchApproval,
  };
}

function needEmployee(ctx: AppContext) {
  if (!ctx.user.employeeId) throw new PunchError(403, "no_employee", "Your account isn't linked to an employee record, so you can't punch. Ask HR.");
  return ctx.user.employeeId;
}

/** Reporting manager plus every HR Admin who has an employee record (never the requester). */
async function outsideApprovers(tenantId: string, requesterId: string, managerId: string | null) {
  const out: { employeeId: string; as: "MANAGER" | "HR_ADMIN" }[] = [];
  if (managerId && managerId !== requesterId) {
    const m = await prisma.employee.findFirst({ where: { id: managerId, tenantId, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } }, select: { id: true } });
    if (m) out.push({ employeeId: m.id, as: "MANAGER" });
  }
  const hr = await prisma.userRole.findMany({
    where: { tenantId, role: "HR_ADMIN", revokedAt: null, user: { isActive: true, employeeId: { not: null }, employee: { status: { not: "EXITED" } } } },
    select: { user: { select: { employeeId: true } } },
  });
  for (const r of hr) {
    const id = r.user.employeeId!;
    if (id !== requesterId && !out.some((o) => o.employeeId === id)) out.push({ employeeId: id, as: "HR_ADMIN" });
  }
  return out;
}

const APPROVAL_RULE_TEXT = {
  ANY_ONE: "Either the reporting manager or HR can approve",
  BOTH: "Both the reporting manager and HR must approve",
} as const;

function statusFromApproval(s: string | null | undefined): PunchStatus {
  if (!s) return "AUTO_APPROVED";
  if (s === "APPROVED" || s === "AUTO_APPROVED") return "APPROVED";
  if (s === "REJECTED" || s === "WITHDRAWN" || s === "CANCELLED") return "REJECTED";
  return "PENDING_APPROVAL";
}

function resultMessage(status: PunchStatus, inside: boolean, fenceName: string | null, outsideByM: number | null, mode: "ANY_ONE" | "BOTH", why?: "MOCK" | "SUSPECT") {
  if (inside && status === "PENDING_APPROVAL")
    return why === "SUSPECT"
      ? "Punch saved, but something about it looks wrong (phone clock or location), so it was sent to your manager and HR to check."
      : "Punch saved, but your phone reported a faked location, so it was sent to your manager and HR for approval.";
  if (inside) return `Punch recorded at ${fenceName ?? "your work location"}.`;
  const where = fenceName && outsideByM !== null ? ` You were ${formatDistance(outsideByM)} outside ${fenceName}.` : "";
  if (status === "PENDING_APPROVAL")
    return `Punch saved and sent to your manager and HR for approval.${where}${mode === "BOTH" ? " Both need to approve it." : ""}`;
  if (status === "APPROVED") return "Punch recorded and approved.";
  if (status === "REJECTED") return "This punch was not approved.";
  return "Punch recorded.";
}

/** Builds the API result for a stored punch (used for new punches and for retries). */
async function describeStored(tenantId: string, rawPunchId: string, result: MobilePunchResult["result"], mode: "ANY_ONE" | "BOTH"): Promise<MobilePunchResult> {
  const raw = await prisma.rawPunch.findFirstOrThrow({ where: { id: rawPunchId, tenantId }, select: { id: true, punchLocal: true, direction: true, flags: true, payload: true } });
  const detail = await prisma.mobilePunchDetail.findUnique({ where: { rawPunchId } });
  const appr = detail?.approvalRequestId
    ? await prisma.approvalRequest.findFirst({ where: { id: detail.approvalRequestId, tenantId }, select: { id: true, status: true } })
    : null;
  const fence = detail?.geofenceId ? await prisma.geofence.findFirst({ where: { id: detail.geofenceId, tenantId }, select: { id: true, name: true } }) : null;
  const inside = detail?.insideGeofence ?? false;
  const status: PunchStatus = detail?.approvalRequestId ? statusFromApproval(appr?.status ?? "PENDING") : inside ? "AUTO_APPROVED" : statusFromApproval("PENDING");
  const outsideByM = inside ? 0 : ((raw.payload as { outsideByM?: number | null } | null)?.outsideByM ?? null);
  return {
    result,
    rawPunchId: raw.id,
    punchLocal: localIso(raw.punchLocal),
    direction: raw.direction === "IN" || raw.direction === "OUT" ? raw.direction : null,
    insideGeofence: inside,
    geofence: fence,
    outsideByM,
    status,
    approvalRequestId: appr?.id ?? null,
    flags: raw.flags,
    message: resultMessage(status, inside, fence?.name ?? null, outsideByM, mode, detail?.isMockLocation ? "MOCK" : "SUSPECT"),
  };
}

export async function recordMobilePunch(ctx: AppContext, body: MobilePunchRequest): Promise<{ status: 200 | 201; data: MobilePunchResult }> {
  const employeeId = needEmployee(ctx);
  const tenantId = ctx.tenant.id;
  const dedupeKey = mobileDedupeKey(tenantId, body.clientMutationId);

  // A retry of a punch we already stored: same answer, nothing new written.
  const prior = await prisma.rawPunch.findUnique({ where: { tenantId_dedupeKey: { tenantId, dedupeKey } }, select: { id: true, employeeId: true } });
  if (prior) {
    if (prior.employeeId !== employeeId) throw new PunchError(409, "conflict", "This punch id was already used. Update the app and try again.");
    return { status: 200, data: await describeStored(tenantId, prior.id, "DUPLICATE", ctx.tenant.outsidePunchApproval) };
  }

  const receivedAt = new Date();
  const clientAt = new Date(body.clientAt);
  const settings = await getAttendanceSettings(tenantId);
  // Saved on the phone at a site with no network: the phone's time since boot shows when the tap
  // really was, so a changed phone clock doesn't move the punch.
  const proof = { elapsedAtTapMs: body.elapsedAtTapMs, elapsedAtSendMs: body.elapsedAtSendMs };
  const clock = clockCheck(clientAt, receivedAt, proof);
  const punchAt = clock.flag && clock.realAt ? clock.realAt : clientAt;
  const offlineMs = settings.offlinePunchDays * DAY_MS;
  if (punchAt.getTime() > receivedAt.getTime() + FUTURE_SLACK_MS || receivedAt.getTime() - punchAt.getTime() > offlineMs)
    throw new PunchError(
      422,
      "invalid_punch_time",
      receivedAt.getTime() - punchAt.getTime() > offlineMs
        ? `This punch was saved on the phone more than ${settings.offlinePunchDays} day${settings.offlinePunchDays === 1 ? "" : "s"} ago, so it can't be sent now. Raise a regularisation for that day instead.`
        : "The punch time on your phone isn't valid. Check the phone's date and time, or raise a regularisation instead.",
    );

  const punchLocal = istWallClock(punchAt);
  const day = istDate(punchAt);
  const pc = await loadPunchContext(tenantId, employeeId, day);
  if (!pc || pc.emp.status === "EXITED") throw new PunchError(403, "forbidden", "Your employment record is closed, so you can't punch. Ask HR.");
  if (!allowsPhone(pc.source)) throw new PunchError(403, "forbidden", "Phone punching is not switched on for you. Use the biometric machine, or ask HR.");
  if (pc.selfieRequired && !body.selfieDocumentId) throw new PunchError(422, "selfie_required", "Take a selfie to punch.");
  // The selfie must be this person's, unused and recent (uploaded first through POST /api/v1/attendance/selfies).
  let selfieId: string | null = null;
  if (body.selfieDocumentId) {
    try {
      selfieId = await checkSelfieForPunch(tenantId, employeeId, body.selfieDocumentId);
    } catch (e) {
      if (e instanceof SelfieError) throw new PunchError(422, "selfie_required", e.message);
      throw e;
    }
  }

  const fr = checkFences(body.lat, body.lng, body.accuracyM, pc.fences);
  // A faked location (mock-location app, emulator): by default refuse and alert HR; HR can switch the setting
  // to "record it and send for approval" (manager and HR decide, even when the faked point is inside a fence).
  const mock = !!body.isMockLocation;
  if (mock) {
    const refuse = settings.mockLocationAction === "REFUSE_AND_ALERT";
    await raiseAlert(tenantId, {
      kind: "MOCK_LOCATION",
      employeeId,
      title: refuse ? "Phone punch refused: faked location" : "Phone punch with a faked location sent for approval",
      message: refuse
        ? `${pc.emp.fullName} tried to punch at ${formatWallClock(punchLocal)} while the phone reported a faked location. The punch wasn't recorded.`
        : `${pc.emp.fullName} punched at ${formatWallClock(punchLocal)} while the phone reported a faked location. It waits for the manager and HR.`,
      details: { lat: body.lat, lng: body.lng, accuracyM: body.accuracyM, clientAt: body.clientAt, direction: body.direction ?? null, refused: refuse },
    });
    if (refuse) {
      throw new PunchError(422, "mock_location", "Your phone is reporting a faked location, so the punch wasn't recorded. Turn off any location-changing app and try again. HR has been told.");
    }
  }
  if (!fr.inside && pc.refuseOutside) {
    const msg = fr.fence
      ? `You are ${formatDistance(fr.outsideByM ?? 0)} outside ${fr.fence.name} (allowed ${fr.fence.radiusM} m). Punch not recorded.`
      : "No punch location is set up for your branch yet, so the punch wasn't recorded. Ask HR.";
    throw new PunchError(422, "outside_geofence", msg);
  }

  const suspect = await suspectChecks(tenantId, employeeId, { clientAt, receivedAt, lat: body.lat, lng: body.lng, accuracyM: body.accuracyM, proof, istDay: day });
  const suspectHold = suspect.flags.length > 0 && settings.suspectPunchAction === "RECORD_FOR_APPROVAL";
  const flags = [
    ...(fr.inside ? [] : ["OUTSIDE_GEOFENCE"]),
    ...(body.isMockLocation ? ["MOCK_LOCATION"] : []),
    ...(body.savedOffline || Math.abs(receivedAt.getTime() - punchAt.getTime()) > CLOCK_SKEW_MS ? ["LATE_SYNC"] : []),
    ...suspect.flags,
  ];
  const { selfieDocumentId: _selfie, ...rest } = body;
  void _selfie;
  const payload = {
    ...rest,
    outsideByM: fr.outsideByM,
    nearestGeofenceId: fr.fence?.id ?? null,
    receivedAt: receivedAt.toISOString(),
    ...(suspect.flags.length ? { checks: suspect.reasons } : {}),
    ...(clock.flag ? { phoneClockOffByMs: clock.offByMs, recordedAt: punchAt.toISOString() } : {}),
  };
  const needsApproval = !fr.inside || mock || suspectHold;
  if (suspect.flags.length) {
    await raiseAlert(tenantId, {
      kind: "SUSPECT_PUNCH",
      employeeId,
      title: suspectHold ? "Phone punch sent for checking" : "Phone punch that looks wrong",
      message: `${pc.emp.fullName} punched at ${formatWallClock(punchLocal)}. ${suspect.reasons.join(" ")}${suspectHold ? " It waits for the manager and HR." : " It was kept as approved."}`,
      details: { flags: suspect.flags, lat: body.lat, lng: body.lng, accuracyM: body.accuracyM, phoneTime: body.clientAt, recordedAt: punchAt.toISOString(), held: suspectHold },
    });
  }
  const approvers = needsApproval ? await outsideApprovers(tenantId, employeeId, pc.emp.reportingManagerId) : [];
  const mode = pc.approvalMode;

  let rawPunchId: string;
  let approvalRequestId: string | null = null;
  try {
    const out = await prisma.$transaction(async (tx) => {
      const raw = await tx.rawPunch.create({
        data: {
          tenantId,
          dedupeKey,
          source: "MOBILE",
          employeeId,
          punchLocal,
          punchUtc: punchAt,
          direction: body.direction ?? null,
          gpsLat: body.lat,
          gpsLng: body.lng,
          flags,
          payload: payload as Prisma.InputJsonValue,
          receivedAt,
        },
      });
      let apprId: string | null = null;
      if (needsApproval) {
        const where = fr.inside && fr.fence ? `${mock ? "Faked location reported" : "Punched"} inside ${fr.fence.name}` : fr.fence
          ? `${formatDistance(fr.outsideByM ?? 0)} outside ${fr.fence.name}`
          : "No punch location set up";
        const appr = await tx.approvalRequest.create({
          data: {
            tenantId,
            module: "attendance",
            requestType: "MOBILE_PUNCH_OUTSIDE",
            entityType: "RawPunch",
            entityId: raw.id,
            requesterEmployeeId: employeeId,
            chainSnapshot: { mode, approvers } as Prisma.InputJsonValue,
            summary: {
              title: mock ? "Phone punch with a faked location" : fr.inside && suspectHold ? "Phone punch that needs checking" : pc.hasAssigned ? "Phone punch outside assigned locations" : "Phone punch outside the branch location",
              when: formatWallClock(punchLocal),
              where,
              reason: body.note ?? null,
              direction: body.direction ?? null,
              approvalRule: APPROVAL_RULE_TEXT[mode],
              approvalMode: mode,
              lat: body.lat,
              lng: body.lng,
              accuracyM: Math.round(body.accuracyM),
              mockLocation: !!body.isMockLocation,
              checks: suspect.reasons.length ? suspect.reasons : null,
              savedOffline: flags.includes("LATE_SYNC"),
            },
          },
        });
        if (approvers.length) {
          await tx.approvalStep.createMany({
            data: approvers.map((a) => ({ tenantId, requestId: appr.id, order: 1, approverEmployeeId: a.employeeId, source: "RULE" as const })),
          });
        }
        apprId = appr.id;
      }
      await tx.mobilePunchDetail.create({
        data: {
          tenantId,
          rawPunchId: raw.id,
          selfieDocumentId: selfieId,
          lat: body.lat,
          lng: body.lng,
          accuracyM: Math.round(body.accuracyM),
          insideGeofence: fr.inside,
          geofenceId: fr.fence?.id ?? null,
          isMockLocation: !!body.isMockLocation,
          clientAt,
          approvalRequestId: apprId,
        },
      });
      if (selfieId) await linkSelfie(tx, tenantId, selfieId, raw.id);
      await enqueueRecompute(tenantId, employeeId, [day], "MOBILE_PUNCH", tx);
      return { rawPunchId: raw.id, apprId };
    });
    rawPunchId = out.rawPunchId;
    approvalRequestId = out.apprId;
  } catch (e) {
    if (e instanceof SelfieError) throw new PunchError(422, "selfie_required", e.message);
    // A concurrent retry with the same clientMutationId won the race.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.rawPunch.findUnique({ where: { tenantId_dedupeKey: { tenantId, dedupeKey } }, select: { id: true } });
      if (again) return { status: 200, data: await describeStored(tenantId, again.id, "DUPLICATE", mode) };
    }
    throw e;
  }

  const status: PunchStatus = needsApproval ? "PENDING_APPROVAL" : "AUTO_APPROVED";
  return {
    status: 201,
    data: {
      result: "APPLIED",
      rawPunchId,
      punchLocal: localIso(punchLocal),
      direction: body.direction ?? null,
      insideGeofence: fr.inside,
      geofence: fr.fence ? { id: fr.fence.id, name: fr.fence.name } : null,
      outsideByM: fr.outsideByM,
      status,
      approvalRequestId,
      flags,
      message: resultMessage(status, fr.inside, fr.fence?.name ?? null, fr.outsideByM, mode, mock ? "MOCK" : "SUSPECT"),
    },
  };
}

/** What the phone app needs before showing the punch button. */
export async function getPunchSettings(ctx: AppContext): Promise<PunchSettings> {
  const employeeId = needEmployee(ctx);
  const tenantId = ctx.tenant.id;
  const day = istDate();
  const pc = await loadPunchContext(tenantId, employeeId, day);
  if (!pc) throw new PunchError(404, "no_employee", "We couldn't find your employee record. Ask HR.");

  const start = dateOnly(day);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  const punches = await prisma.rawPunch.findMany({
    where: { tenantId, employeeId, punchLocal: { gte: start, lt: end } },
    orderBy: { punchLocal: "asc" },
    take: 50,
    select: { id: true, punchUtc: true, punchLocal: true, direction: true, source: true },
  });
  const details = await prisma.mobilePunchDetail.findMany({
    where: { tenantId, rawPunchId: { in: punches.map((p) => p.id) } },
    select: { rawPunchId: true, insideGeofence: true, approvalRequestId: true },
  });
  const apprIds = details.map((d) => d.approvalRequestId).filter((x): x is string => !!x);
  const apprs = apprIds.length ? await prisma.approvalRequest.findMany({ where: { tenantId, id: { in: apprIds } }, select: { id: true, status: true } }) : [];
  const apprStatus = new Map(apprs.map((a) => [a.id, a.status]));
  const detailBy = new Map(details.map((d) => [d.rawPunchId, d]));
  const todayPunches: TodayPunch[] = punches.map((p) => {
    const d = detailBy.get(p.id);
    const phone = p.source === "MOBILE";
    return {
      id: p.id,
      at: p.punchUtc.toISOString(),
      punchLocal: localIso(p.punchLocal),
      direction: p.direction,
      source: phone ? "PHONE" : "MACHINE",
      insideGeofence: phone ? (d?.insideGeofence ?? null) : null,
      status: !phone ? "NOT_NEEDED" : d?.approvalRequestId ? statusFromApproval(apprStatus.get(d.approvalRequestId) ?? "PENDING") : d?.insideGeofence ? "AUTO_APPROVED" : statusFromApproval("PENDING"),
    };
  });

  const phone = allowsPhone(pc.source);
  const outsidePolicy = pc.refuseOutside ? "REFUSE" : "APPROVAL";
  const message = !phone
    ? "Phone punching is not switched on for you. Use the biometric machine."
    : pc.fences.length === 0
      ? outsidePolicy === "REFUSE"
        ? "No punch location is set up for your branch yet. Ask HR."
        : "No punch location is set up yet, so each phone punch goes to your manager and HR for approval."
      : outsidePolicy === "REFUSE"
        ? "Punch from inside your work location."
        : "Punches inside your locations are approved straight away. Others go to your manager and HR.";

  return {
    date: day,
    effectiveSource: pc.source,
    sourceFrom: pc.sourceFrom,
    phonePunchAllowed: phone,
    selfieRequired: pc.selfieRequired,
    outsidePolicy,
    approvalMode: pc.approvalMode,
    hasAssignedLocations: pc.hasAssigned,
    geofences: pc.fences.map((f) => ({ id: f.id, name: f.name, lat: f.lat, lng: f.lng, radiusM: f.radiusM, origin: f.origin })),
    todayPunches,
    offlineMaxDays: (await getAttendanceSettings(tenantId)).offlinePunchDays,
    message,
  };
}
