import { readJsonObject } from "@/lib/api/route-helpers";
import { garminConfig, isWebhookSecret } from "@/lib/garmin/config";
import { keepGarminLinksAlive } from "@/lib/garmin/connection";
import { ingestGarmin, pullGarmin } from "@/lib/garmin/ingest";
import { NextResponse, after } from "next/server";

/** Long enough to fetch a few large activities after answering. */
export const maxDuration = 60;

/**
 * Garmin's notifications (issue #966), for every summary type and for
 * deregistrations. Pushes carry the data and are stored before answering, so
 * a failure is a 500 and Garmin sends it again. Pings only carry an address
 * on Garmin's API; Garmin wants its 200 first, so those are fetched after.
 * Activity details are best set to ping: a long one can outgrow what the
 * host accepts in a request.
 */
export async function POST(request: Request, context: { params: Promise<{ secret: string }> }) {
  const config = garminConfig();
  const { secret } = await context.params;
  if (!config || !isWebhookSecret(secret, config)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await readJsonObject(request);
  // Nothing readable, and a retry would send the same thing.
  if (!body) return new NextResponse(null, { status: 200 });
  const { userIds, pulls } = await ingestGarmin(body);
  if (userIds.length > 0) {
    after(async () => {
      await pullGarmin(pulls);
      await keepGarminLinksAlive(userIds, config).catch((error) => {
        console.error("[garmin] renewing a link failed:", error);
      });
    });
  }
  return new NextResponse(null, { status: 200 });
}
