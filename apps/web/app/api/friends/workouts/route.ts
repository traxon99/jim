import { unauthenticated } from "@/lib/api/route-helpers";
import { UnauthenticatedError, withUserDb } from "@/lib/db/user-scoped";
import { loadFriendWorkouts } from "@/lib/friends/feed-data";
import { NextResponse } from "next/server";

function friendIdFrom(request: Request): string | null {
  const value = new URL(request.url).searchParams.get("friendId");
  return value && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}

/** Accepted friends' latest finished workouts (lib/friends/feed-data.ts). */
export async function GET(request: Request) {
  const friendId = friendIdFrom(request);
  try {
    const workouts = await withUserDb((tx) => loadFriendWorkouts(tx, friendId), {
      readOnly: true,
    });
    return NextResponse.json({ workouts });
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return unauthenticated();
    }
    throw error;
  }
}
