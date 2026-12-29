"use client";

import { Avatar } from "@/components/friends/avatar";
import { PostToFriendsButton } from "@/components/friends/post-to-friends-button";
import { Dumbbell, Send, Trophy } from "@/components/icons/solar";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { db } from "@/lib/db/schema";
import { workoutPostDraft } from "@/lib/friends/post-drafts";
import type { OwnPost } from "@/lib/friends/types";
import { useFriends } from "@/lib/friends/use-friends";
import { useSessionList } from "@/lib/history/use-session-list";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import type { RoutineIconColor, RoutineIconShape, SessionListEntry } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import type { ReactNode } from "react";

const POST_DATE: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };

type RoutineIcon = { iconShape: RoutineIconShape; iconColor: RoutineIconColor };

function minutes(entry: SessionListEntry): string | null {
  if (!entry.endedAt) return null;
  return `${Math.max(1, Math.round((entry.endedAt.getTime() - entry.startedAt.getTime()) / 60_000))}m`;
}

function WorkoutTile({ routine }: { routine: RoutineIcon | undefined }) {
  if (routine) return <RoutineIconTile shape={routine.iconShape} color={routine.iconColor} />;
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.06] text-zinc-500 dark:bg-white/10"
    >
      <Dumbbell className="h-4 w-4" strokeWidth={2} />
    </span>
  );
}

function TrophyTile() {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-purple-500/12 text-purple-600 dark:bg-purple-400/15 dark:text-purple-300"
    >
      <Trophy className="h-4 w-4" strokeWidth={1.75} />
    </span>
  );
}

function CardHead({ tile, title, meta }: { tile: ReactNode; title: string; meta: string }) {
  return (
    <div className="flex items-center gap-3">
      {tile}
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-base font-bold">{title}</span>
        <span className="text-[13px] text-zinc-500 dark:text-zinc-500">{meta}</span>
      </div>
    </div>
  );
}

function WorkoutStats({ entry, units }: { entry: SessionListEntry; units: string }) {
  return (
    <dl className="flex gap-5">
      {entry.totalVolume > 0 && (
        <Stat label="Volume" unit={units}>
          {Math.round(entry.totalVolume).toLocaleString()}
        </Stat>
      )}
      <Stat label="Sets">{entry.setCount}</Stat>
      {entry.prCount > 0 && <Stat label="PRs">{entry.prCount}</Stat>}
    </dl>
  );
}

function Stat({ label, unit, children }: { label: string; unit?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-500">{label}</dt>
      <dd className="text-xl font-bold tabular-nums tracking-[-0.02em]">
        {children}
        {unit && (
          <span className="ml-0.5 text-[13px] font-semibold text-zinc-500 dark:text-zinc-500">
            {unit}
          </span>
        )}
      </dd>
    </div>
  );
}

/**
 * Your own Posts tab (#978): one card per post. A workout you posted shows
 * its volume, sets and PRs from local history and opens it in History.
 * Before your first post, your last workout waits as a dashed card with
 * "Share with friends" inside it.
 */
export function ProfilePostCards({
  posts,
  onPosted,
  onRetry,
}: {
  /** Null while loading; an error when the load failed. */
  posts: readonly OwnPost[] | { error: string } | null;
  onPosted: () => void;
  onRetry: () => void;
}) {
  const list = useSessionList();
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const routines = useLiveQuery(() => db.routines.toArray(), []);
  const { load } = useFriends();

  if (posts !== null && "error" in posts) {
    return (
      <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-500">{posts.error}</p>
        <button
          type="button"
          data-ripple
          onClick={onRetry}
          className="press flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-foreground"
        >
          Try again
        </button>
      </div>
    );
  }
  if (posts === null || !list) return null;

  const entryById = new Map(list.entries.map((entry) => [entry.id, entry]));
  const routineBySession = new Map<string, RoutineIcon>();
  const routineById = new Map((routines ?? []).map((routine) => [routine.id, routine]));
  for (const session of list.sessions) {
    const routine = session.routineId ? routineById.get(session.routineId) : undefined;
    if (routine && !routine.oneOff) routineBySession.set(session.id, routine);
  }

  if (posts.length === 0) {
    const last = list.entries
      .filter((entry) => entry.endedAt)
      .sort((a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0))[0];
    if (!last?.endedAt) return null;
    const friends =
      load.status === "ready"
        ? load.friends.filter((friend) => friend.status === "accepted").slice(0, 3)
        : [];
    const duration = minutes(last);
    return (
      <div className="flex flex-col gap-2.5 px-4">
        <section
          aria-label={`${last.name ?? "Workout"}, not posted yet`}
          className="flex flex-col gap-3 rounded-card border-[1.5px] border-dashed border-zinc-900/30 p-4 dark:border-white/30"
        >
          <CardHead
            tile={<WorkoutTile routine={routineBySession.get(last.id)} />}
            title={last.name?.trim() || "Workout"}
            meta={[last.startedAt.toLocaleDateString(undefined, POST_DATE), duration]
              .filter(Boolean)
              .join(" · ")}
          />
          <WorkoutStats entry={last} units={settings.units} />
          <PostToFriendsButton
            draft={workoutPostDraft(
              last,
              {
                totalVolume: last.totalVolume,
                durationSeconds: Math.round(
                  (last.endedAt.getTime() - last.startedAt.getTime()) / 1000,
                ),
                setCount: last.setCount,
                prCount: last.prCount,
              },
              settings.units,
            )}
            label="Share with friends"
            onPosted={onPosted}
            className="press min-h-[52px] w-full justify-start! gap-2.5! rounded-full bg-zinc-900/[0.07] py-2 pr-2 pl-2.5 text-[15px] font-semibold dark:bg-white/[0.12]"
          >
            {friends.length > 0 && (
              <span className="flex" aria-hidden="true">
                {friends.map((friend, index) => (
                  <Avatar
                    key={friend.userId}
                    username={friend.username}
                    avatar={friend.avatar}
                    className={`h-[30px] w-[30px] border-2 border-background text-[13px] ${index > 0 ? "-ml-2.5" : ""}`}
                  />
                ))}
              </span>
            )}
            <span className={`flex-1 text-left ${friends.length === 0 ? "pl-2" : ""}`}>
              Share with friends
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-accent-foreground">
              <Send className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </span>
          </PostToFriendsButton>
        </section>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2.5 px-4">
      {posts.map((post) => {
        const entry = post.sessionId ? entryById.get(post.sessionId) : undefined;
        const date = new Date(post.createdAt).toLocaleDateString(undefined, POST_DATE);
        if (post.kind === "workout" && entry) {
          const duration = minutes(entry);
          return (
            <li key={post.postId}>
              <Link
                href={`/history/${entry.id}`}
                data-ripple
                className="surface press flex flex-col gap-3 p-4"
              >
                <CardHead
                  tile={<WorkoutTile routine={routineBySession.get(entry.id)} />}
                  title={post.title}
                  meta={[entry.startedAt.toLocaleDateString(undefined, POST_DATE), duration]
                    .filter(Boolean)
                    .join(" · ")}
                />
                <WorkoutStats entry={entry} units={settings.units} />
              </Link>
            </li>
          );
        }
        const body = (
          <>
            <CardHead
              tile={post.kind === "workout" ? <WorkoutTile routine={undefined} /> : <TrophyTile />}
              title={post.title}
              meta={date}
            />
            {post.detail && <p className="text-[15px] font-semibold">{post.detail}</p>}
          </>
        );
        return (
          <li key={post.postId}>
            {post.sessionId ? (
              <Link
                href={`/history/${post.sessionId}`}
                data-ripple
                className="surface press flex flex-col gap-3 p-4"
              >
                {body}
              </Link>
            ) : (
              <div className="surface flex flex-col gap-3 p-4">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
