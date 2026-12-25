import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { authorizeUrl } from "@/lib/garmin/client";
import { garminConfig } from "@/lib/garmin/config";
import { requireUserId } from "@/lib/strava/auth";
import { signState } from "@/lib/strava/crypto";
import { NextResponse } from "next/server";

/**
 * Starts Connect Garmin (issue #966): sends the signed-in user to Garmin's
 * own sign-in page, so a Garmin password never touches Jim. The signed
 * `state` ties the round trip to this user.
 */
export async function GET(request: Request) {
  const config = garminConfig();
  if (!config) return NextResponse.json({ error: "Garmin is not set up" }, { status: 503 });
  try {
    const userId = await requireUserId();
    const redirectUri = new URL("/api/garmin/callback", request.url).href;
    return NextResponse.redirect(
      authorizeUrl(config, signState(userId, config.tokenKey), redirectUri),
    );
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
