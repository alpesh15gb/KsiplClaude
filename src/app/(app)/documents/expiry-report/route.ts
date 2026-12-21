import { getContext } from "@/lib/auth/session";
import { istStamp, jsonError, xlsxResponse } from "@/lib/excel/http";
import { writeWorkbook } from "@/lib/excel/workbook";
import { expiryReportRows } from "@/lib/services/documents";

export const dynamic = "force-dynamic";

const STATE = { expired: "Expired", due: "Within 30 days", soon: "Within 60 days", ok: "Valid", none: "" } as const;

/** Every current document that has an expiry date, soonest first. */
export async function GET() {
  const ctx = await getContext();
  if (!ctx) return jsonError("You're signed out. Sign in again and retry.", 401);
  const r = await expiryReportRows(ctx);
  if (!r.ok) return jsonError(r.error, r.status);
  const file = writeWorkbook({
    title: "Document expiry",
    sheets: [
      {
        name: "Document expiry",
        columns: [
          { header: "Employee code", width: 14, kind: "code" },
          { header: "Name", width: 26 },
          { header: "Department", width: 20 },
          { header: "Designation", width: 20 },
          { header: "Document", width: 30 },
          { header: "Number (last 4)", width: 14, kind: "code" },
          { header: "Valid until", width: 14, kind: "date" },
          { header: "Days left", width: 10 },
          { header: "Expiry", width: 16 },
          { header: "HR check", width: 16 },
        ],
        rows: r.data.map((d) => [
          d.emp?.code ?? "",
          d.emp?.fullName ?? "",
          d.emp?.department?.name ?? "",
          d.emp?.designation?.name ?? "",
          d.title === d.typeLabel ? d.title : `${d.title} (${d.typeLabel})`,
          d.numberLast4 ?? "",
          d.expiresOn ? new Date(`${d.expiresOn}T00:00:00Z`) : "",
          d.daysLeft ?? "",
          d.expiry === "expired" ? { v: STATE.expired, style: "problem" as const } : STATE[d.expiry],
          d.status === "VERIFIED" ? "Verified" : d.status === "PENDING" ? "Waiting for HR" : "Sent back",
        ]),
      },
    ],
  });
  return xlsxResponse(file, `document-expiry-${istStamp()}.xlsx`);
}
