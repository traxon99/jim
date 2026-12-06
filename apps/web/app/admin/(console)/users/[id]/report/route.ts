import { liftingReportFileName, renderLiftingReportPdf } from "@/lib/admin/lifting-report-pdf";
import { loadAdminAccess } from "@/lib/admin/load-access";
import { serviceDb } from "@/lib/db/user-scoped";
import { dayKey } from "@jim/core";
import { loadLiftingReport } from "@jim/db/admin";
import type { NextRequest } from "next/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET ?from=YYYY-MM-DD&to=YYYY-MM-DD: one user's lifting report as a PDF
 * download (issue #934). Same gate as every admin page (admin role + TOTP,
 * 404 otherwise); each download is written to the audit log.
 */
export async function GET(request: NextRequest, context: RouteContext<"/admin/users/[id]/report">) {
  const access = await loadAdminAccess();
  if (access.status !== "ok") return new Response("Not found", { status: 404 });
  const { id } = await context.params;
  if (!UUID.test(id)) return new Response("Not found", { status: 404 });

  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  const result = await loadLiftingReport(serviceDb(), { id: access.userId, via: "web" }, id, {
    from,
    to,
  });
  if (!result.ok) {
    return new Response(result.error, {
      status: result.error === "No such account" ? 404 : 400,
    });
  }

  const pdf = await renderLiftingReportPdf(
    result.account,
    result.report,
    dayKey(new Date(), result.account.timeZone ?? undefined),
  );
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${liftingReportFileName(result.account, result.report)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
