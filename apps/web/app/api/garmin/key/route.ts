import { readJsonObject, unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { serviceDb } from "@/lib/db/user-scoped";
import { GarminApiError } from "@/lib/garmin/client";
import {
  claimKeyAttempt,
  isPersonalConnection,
  personalSealKey,
  savePersonalKey,
} from "@/lib/garmin/personal";
import { isPersonalKey } from "@/lib/garmin/personal-client";
import { requireUserId } from "@/lib/strava/auth";
import { getGarminConnection } from "@jim/db";
import { NextResponse } from "next/server";

const REJECTED = "Garmin didn't accept that key.";

/** Connects Garmin with the user's own personal API key (issue #972). */
export async function POST(request: Request) {
  const sealKey = personalSealKey();
  if (!sealKey) return NextResponse.json({ error: "Garmin is not set up" }, { status: 503 });
  const body = await readJsonObject(request);
  try {
    const userId = await requireUserId();
    const key = typeof body?.key === "string" ? body.key.trim() : null;
    if (!isPersonalKey(key)) return NextResponse.json({ error: REJECTED }, { status: 400 });
    const current = await getGarminConnection(serviceDb(), userId);
    if (current && !current.signedOutAt && !isPersonalConnection(current.garminUserId)) {
      // Its registration at Garmin has to be ended first, which Disconnect does.
      return NextResponse.json({ error: "Garmin is already connected" }, { status: 409 });
    }
    if (!(await claimKeyAttempt(userId))) {
      return NextResponse.json({ error: "Too many tries. Try again later." }, { status: 429 });
    }
    await savePersonalKey(userId, key, sealKey);
    return NextResponse.json({ connected: true });
  } catch (error) {
    if (error instanceof GarminApiError) {
      return error.signedOut
        ? NextResponse.json({ error: REJECTED }, { status: 400 })
        : NextResponse.json({ error: "Couldn't reach Garmin. Try again." }, { status: 502 });
    }
    return unauthenticatedOrThrow(error);
  }
}
