import { readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { personalSealKey, pullPersonal } from "@/lib/garmin/personal";
import { requireUserId } from "@/lib/strava/auth";
import { NextResponse } from "next/server";

/** Long enough for a first pull, which reads a month and several activity files. */
export const maxDuration = 60;

/**
 * Asks Garmin for new data with the user's personal API key (issue #972).
 * The phone calls this whenever it opens; `forced` is the Refresh button.
 */
export async function POST(request: Request) {
  const body = await readJsonObject(request);
  try {
    const userId = await requireUserId();
    const sealKey = personalSealKey();
    const result = sealKey
      ? await pullPersonal(userId, sealKey, { forced: body?.forced === true })
      : "skipped";
    return NextResponse.json({ result });
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
