import { unauthenticated } from "@/lib/api/route-helpers";
import { UnauthenticatedError, verifiedUser, withVerifiedUserDb } from "@/lib/db/user-scoped";
import {
  loadActivityUnread,
  loadFriendPosts,
  loadFriendSuggestions,
  loadFriendWorkouts,
  loadFriendsPayload,
} from "@/lib/friends/feed-data";
import type { FriendsHomePayload } from "@/lib/friends/types";
import { loadWeekRingPeople } from "@/lib/friends/week-rings-data";
import { sortWeekRingPeople } from "@jim/core";
import { NextResponse } from "next/server";

/**
 * Everything the Friends tab shows, in one request (#954): your friend list,
 * week rings, friends' workouts and posts, People you may know and the
 * activity bell's dot. It was six requests, two of them waiting on the
 * first, each paying its own auth check and transaction.
 *
 * Verified once, then three read-only transactions side by side on separate
 * pooled connections, so the slowest (friend_workouts) sets the pace rather
 * than the sum. None draws a server_seq, so none takes the sync lock.
 */
export async function GET() {
  try {
    const { userId, email } = await verifiedUser();
    const read = { readOnly: true };
    const [people, workouts, posts] = await Promise.all([
      withVerifiedUserDb(
        userId,
        async (tx) => {
          // Pipelined on the one connection.
          const [friends, rings, suggestions, activityUnread] = await Promise.all([
            loadFriendsPayload(tx, userId, email),
            loadWeekRingPeople(tx, userId, email),
            loadFriendSuggestions(tx),
            loadActivityUnread(tx),
          ]);
          return { friends, rings: sortWeekRingPeople(rings), suggestions, activityUnread };
        },
        read,
      ),
      withVerifiedUserDb(userId, (tx) => loadFriendWorkouts(tx), read),
      withVerifiedUserDb(userId, (tx) => loadFriendPosts(tx), read),
    ]);
    const payload: FriendsHomePayload = { ...people, workouts, posts };
    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return unauthenticated();
    throw error;
  }
}
