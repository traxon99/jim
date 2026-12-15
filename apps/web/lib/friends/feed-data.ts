import { ensureUserRow } from "@/lib/db/ensure-user-row";
import { NO_COMMENTS, loadCommentSummaries } from "@/lib/friends/comment-summaries";
import { loadReactionNames } from "@/lib/friends/reaction-names";
import type {
  FriendEntry,
  FriendPost,
  FriendSuggestion,
  FriendWorkout,
  FriendWorkoutExercise,
  FriendWorkoutMuscle,
  FriendWorkoutRecord,
  FriendsPayload,
  WorkoutReaction,
} from "@/lib/friends/types";
import type { DbOrTx } from "@jim/db";
import { sql } from "drizzle-orm";

/**
 * The reads behind the Friends tab, shared by their own routes and the one
 * combined /api/friends/home request the tab opens with (#954). Friends'
 * data comes only through migration 0023/0025/0031's SECURITY DEFINER
 * functions (ADR-017).
 */

interface FriendRow extends Record<string, unknown> {
  user_id: string;
  username: string;
  avatar: string | null;
  status: FriendEntry["status"];
  direction: FriendEntry["direction"];
  since: Date | string;
}

/** The signed-in user's username, friends and pending requests. */
export async function loadFriendsPayload(
  tx: DbOrTx,
  userId: string,
  email: string,
): Promise<FriendsPayload> {
  const me = await ensureUserRow(tx, userId, email);
  const rows = await tx.execute<FriendRow>(sql`SELECT * FROM list_friends()`);
  return {
    username: me.username,
    avatar: me.avatar,
    friends: rows.map((row) => ({
      userId: row.user_id,
      username: row.username,
      avatar: row.avatar,
      status: row.status,
      direction: row.direction,
      since: new Date(row.since).toISOString(),
    })),
  };
}

interface WorkoutRow extends Record<string, unknown> {
  session_id: string;
  user_id: string;
  username: string;
  avatar: string | null;
  units: FriendWorkout["units"];
  name: string | null;
  started_at: Date | string;
  ended_at: Date | string;
  routine_color: FriendWorkout["routineColor"];
  gym_name: string | null;
  volume: string | number | null;
  muscles: FriendWorkoutMuscle[];
  records: FriendWorkoutRecord[];
  exercises: FriendWorkoutExercise[];
  reactions: WorkoutReaction[];
}

/**
 * Accepted friends' latest finished workouts and their reactions, summarized
 * server-side by `friend_workouts()` (migrations 0023/0025/0031/0061) — a friend's raw
 * rows never leave Postgres, and never reach this user's IndexedDB.
 */
export async function loadFriendWorkouts(
  tx: DbOrTx,
  friendId: string | null = null,
): Promise<FriendWorkout[]> {
  const rows = await tx.execute<WorkoutRow>(
    friendId
      ? sql`SELECT * FROM friend_workouts(30, ${friendId}::uuid)`
      : sql`SELECT * FROM friend_workouts(30)`,
  );
  const sessionIds = rows.map((row) => row.session_id);
  // Both go out together on the transaction's one connection (pipelined).
  const [{ bySession }, { bySession: namesBySession }] = await Promise.all([
    loadCommentSummaries(tx, sessionIds, []),
    loadReactionNames(tx, sessionIds, []),
  ]);
  return rows.map((row) => ({
    sessionId: row.session_id,
    userId: row.user_id,
    username: row.username,
    avatar: row.avatar,
    units: row.units,
    name: row.name,
    startedAt: new Date(row.started_at).toISOString(),
    endedAt: new Date(row.ended_at).toISOString(),
    routineColor: row.routine_color,
    gymName: row.gym_name,
    volume: row.volume === null ? null : Number(row.volume),
    muscles: row.muscles.map((m) => ({ muscle: m.muscle, sets: Number(m.sets) })),
    records: row.records.map((record) => ({
      exercise: record.exercise,
      kind: record.kind,
      value: Number(record.value),
      weight: record.weight === null ? null : Number(record.weight),
      reps: record.reps === null ? null : Number(record.reps),
    })),
    exercises: row.exercises.map((exercise) => ({
      name: exercise.name,
      sets: Number(exercise.sets),
      topWeight: exercise.topWeight === null ? null : Number(exercise.topWeight),
      topReps: exercise.topReps === null ? null : Number(exercise.topReps),
    })),
    reactions: row.reactions.map((reaction) => ({
      kind: reaction.kind,
      count: Number(reaction.count),
      mine: reaction.mine,
    })),
    reactedBy: namesBySession.get(row.session_id) ?? [],
    comments: bySession.get(row.session_id) ?? NO_COMMENTS,
  }));
}

interface PostRow extends Record<string, unknown> {
  post_id: string;
  user_id: string;
  username: string;
  avatar: string | null;
  kind: FriendPost["kind"];
  session_id: string | null;
  title: string;
  detail: string | null;
  caption: string | null;
  created_at: Date | string;
  reactions: WorkoutReaction[];
}

/**
 * Accepted friends' posts (issue #316), newest first, from migration 0031's
 * `friend_posts()` — like their workouts, never read from the posts table
 * directly (ADR-017).
 */
export async function loadFriendPosts(
  tx: DbOrTx,
  friendId: string | null = null,
): Promise<FriendPost[]> {
  const rows = await tx.execute<PostRow>(
    friendId
      ? sql`SELECT * FROM friend_posts(30, ${friendId}::uuid)`
      : sql`SELECT * FROM friend_posts(30)`,
  );
  // A workout post's comments are its workout's; the other kinds have their own.
  const sessionIds = rows.flatMap((row) => (row.session_id ? [row.session_id] : []));
  const postIds = rows.flatMap((row) => (row.session_id ? [] : [row.post_id]));
  const [{ bySession, byPost }, { bySession: namesBySession, byPost: namesByPost }] =
    await Promise.all([
      loadCommentSummaries(tx, sessionIds, postIds),
      loadReactionNames(tx, sessionIds, postIds),
    ]);
  return rows.map((row) => ({
    postId: row.post_id,
    userId: row.user_id,
    username: row.username,
    avatar: row.avatar,
    kind: row.kind,
    sessionId: row.session_id,
    title: row.title,
    detail: row.detail,
    caption: row.caption,
    createdAt: new Date(row.created_at).toISOString(),
    reactions: row.reactions.map((reaction) => ({
      kind: reaction.kind,
      count: Number(reaction.count),
      mine: reaction.mine,
    })),
    reactedBy: row.session_id
      ? (namesBySession.get(row.session_id) ?? [])
      : (namesByPost.get(row.post_id) ?? []),
    comments:
      (row.session_id ? bySession.get(row.session_id) : byPost.get(row.post_id)) ?? NO_COMMENTS,
  }));
}

interface SuggestionRow extends Record<string, unknown> {
  user_id: string;
  username: string;
  avatar: string | null;
  reason: string;
  mutual_count: number;
}

/** People you may know (#754), ranked by mutual friends. */
export async function loadFriendSuggestions(tx: DbOrTx): Promise<FriendSuggestion[]> {
  const rows = await tx.execute<SuggestionRow>(sql`SELECT * FROM friend_suggestions(20)`);
  return rows.map((row) => ({
    userId: row.user_id,
    username: row.username,
    avatar: row.avatar,
    reason: row.reason,
    mutualCount: row.mutual_count,
  }));
}

/** Whether the activity bell has anything new (#753). */
export async function loadActivityUnread(tx: DbOrTx): Promise<boolean> {
  const [row] = await tx.execute<{ has_unread: boolean }>(
    sql`SELECT activity_has_unread() AS has_unread`,
  );
  return row?.has_unread ?? false;
}
