// What the assets module does when one of its approval requests is decided.
// Registered in src/lib/approvals/hooks.ts.
//
// ASSET_REQUEST: approved → the AssetRequest becomes APPROVED (HR then issues an
// asset from stock on /assets/requests); rejected → REJECTED with the reason.
import "server-only";
import type { ApprovalHooks } from "@/lib/approvals/hooks";

export const assetsApprovalHooks: ApprovalHooks = {
  async onDecided(tx, req) {
    if (req.requestType !== "ASSET_REQUEST" || req.entityType !== "AssetRequest") return;
    if (req.status !== "APPROVED" && req.status !== "REJECTED") return;
    await tx.assetRequest.updateMany({
      where: { id: req.entityId, tenantId: req.tenantId, status: "PENDING" },
      data: { status: req.status, decidedAt: new Date(), decisionComment: req.comment ?? null },
    });
  },
  message(requestType, status) {
    if (requestType !== "ASSET_REQUEST") return undefined;
    if (status === "APPROVED") return "Approved. HR will issue it from stock.";
    if (status === "PENDING") return "Your approval is recorded. It now goes to HR.";
    return "Rejected. They'll see your reason.";
  },
};
