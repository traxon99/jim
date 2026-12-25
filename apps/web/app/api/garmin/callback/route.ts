import { unauthenticatedOrThrow } from "@/lib/api/route-helpers";
import { GarminApiError, exchangeCode, fetchGarminUserId } from "@/lib/garmin/client";
import { garminConfig } from "@/lib/garmin/config";
import { saveGarminConnection } from "@/lib/garmin/connection";
import { requireUserId } from "@/lib/strava/auth";
import { verifyState } from "@/lib/strava/crypto";
import { NextResponse } from "next/server";

function back(requestUrl: string, result: "connected" | "error" | "denied" | "taken") {
  const url = new URL("/profile/settings/connections/garmin", requestUrl);
  url.searchParams.set("garmin", result);
  return NextResponse.redirect(url);
}

/**
 * Garmin sends the user back here with a one-time code (issue #966). It is
 * exchanged for tokens, which are stored encrypted and never shown to the
 * phone.
 */
export async function GET(request: Request) {
  const config = garminConfig();
  if (!config) return NextResponse.json({ error: "Garmin is not set up" }, { status: 503 });
  try {
    const userId = await requireUserId();
    const params = new URL(request.url).searchParams;
    if (params.get("error")) return back(request.url, "denied");
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state || !verifyState(state, userId, config.tokenKey)) {
      return back(request.url, "error");
    }
    try {
      const redirectUri = new URL("/api/garmin/callback", request.url).href;
      const tokens = await exchangeCode(config, code, state, redirectUri);
      const garminUserId = await fetchGarminUserId(tokens.accessToken);
      const saved = await saveGarminConnection(userId, garminUserId, tokens, config);
      return back(request.url, saved ? "connected" : "taken");
    } catch (error) {
      if (!(error instanceof GarminApiError)) throw error;
      return back(request.url, "error");
    }
  } catch (error) {
    return unauthenticatedOrThrow(error);
  }
}
