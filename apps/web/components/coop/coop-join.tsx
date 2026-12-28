"use client";

import { Avatar } from "@/components/friends/avatar";
import { LoadingText } from "@/components/loading-text";
import { setActiveCoop } from "@/lib/coop/active";
import { joinCoop, openCoop } from "@/lib/coop/client";
import type { CoopView } from "@/lib/coop/types";
import { db } from "@/lib/db/schema";
import { isStandalone } from "@/lib/pwa/standalone";
import { loadPreviousSets } from "@/lib/sessions/previous-set-lookup";
import { startSessionFromRoutineId } from "@/lib/sessions/start-session";
import { getCachedSettings } from "@/lib/settings";
import { addSharedSnapshot } from "@/lib/sharing/local";
import { COOP_AWAY_MS, matchShareExercises } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

interface LiftRow {
  key: string;
  name: string;
  /** Your own last top working weight on it. */
  weight: number | null;
  plan: string | null;
}

function planLine(sets: number | null, low: number | null, high: number | null): string | null {
  if (!sets) return null;
  if (low && high && low !== high) return `${sets} × ${low}–${high}`;
  const reps = high ?? low;
  return reps ? `${sets} × ${reps}` : `${sets} sets`;
}

/** The host's lifts with your own last weights, for the join card. */
function useLiftRows(view: CoopView | null): LiftRow[] | undefined {
  return useLiveQuery(async () => {
    if (!view) return [];
    const routine = view.snapshot.routines[0];
    if (!routine) return [];
    const matches = matchShareExercises(view.snapshot, await db.exercises.toArray());
    return Promise.all(
      routine.items.map(async (item, index) => {
        const shared = view.snapshot.exercises[item.exercise];
        const exerciseId = matches[item.exercise];
        let weight: number | null = null;
        if (exerciseId) {
          const previous = await loadPreviousSets(exerciseId, "");
          for (const set of previous.working) {
            if (set.weight != null && (weight === null || set.weight > weight)) weight = set.weight;
          }
        }
        return {
          key: `${index}`,
          name: shared?.name ?? "Exercise",
          weight,
          plan: planLine(item.targetSets, item.targetRepsLow, item.targetRepsHigh),
        };
      }),
    );
  }, [view]);
}

/**
 * Joining a friend's live workout from their link (issue #976): their
 * routine, your own weights, one Join. Joining starts the same lifts as a
 * one-off for you, or brings the workout you already have running along.
 */
export function CoopJoin({ code, userId }: { code: string; userId: string | null }) {
  const router = useRouter();
  const [installed, setInstalled] = useState(true);
  const [loaded, setLoaded] = useState<
    { ok: true; view: CoopView } | { ok: false; error: string } | null
  >(null);
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const units = useLiveQuery(async () => (await getCachedSettings()).units, []) ?? "lb";

  useEffect(() => setInstalled(isStandalone()), []);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    void openCoop(code).then((result) => {
      if (!live) return;
      setLoaded(result.ok ? { ok: true, view: result.value } : { ok: false, error: result.error });
    });
    return () => {
      live = false;
    };
  }, [code, userId]);

  const view = loaded?.ok ? loaded.view : null;
  const rows = useLiftRows(view);

  // Safari, or signed out: the installed app is where the workout runs.
  if (!userId || !installed) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-2xl font-bold tracking-[-0.025em]">Lift together</h1>
        <p className="allow-pwa-select font-mono text-4xl font-semibold tracking-[0.2em]">{code}</p>
        <p className="max-w-xs text-[15px] text-zinc-500 dark:text-zinc-400">
          Open Jim, tap the friends button on Lift and enter this code.
        </p>
      </main>
    );
  }

  if (!loaded) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }

  if (!loaded.ok || !view) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-[17px]">{loaded.ok ? "" : loaded.error}</p>
        <Link href="/workout" className="min-h-11 text-[17px] font-semibold text-accent">
          Back to Lift
        </Link>
      </main>
    );
  }

  const host = view.members.find((member) => member.isHost);
  const now = Date.now();
  const live = view.members.some(
    (member) =>
      !member.left &&
      member.stateAt !== null &&
      now - Date.parse(member.stateAt) < COOP_AWAY_MS &&
      !member.state?.finished,
  );
  const others = view.members.filter((member) => !member.left && !member.isMe);

  async function handleJoin() {
    if (!view || !userId || joiningRef.current) return;
    joiningRef.current = true;
    setJoining(true);
    setJoinError(null);
    try {
      const joined = await joinCoop(code);
      if (!joined.ok) {
        setJoinError(joined.error);
        return;
      }
      const running = await db.sessions.filter((s) => !s.endedAt && !s.deletedAt).first();
      if (running) {
        setActiveCoop({ code, sessionId: running.id, routineId: running.routineId });
        router.replace(`/workout/${running.id}`);
        return;
      }
      const added = await addSharedSnapshot(userId, view.snapshot, db, { oneOff: true });
      if (added.kind !== "routine") {
        setJoinError("Couldn't copy this workout. Try again.");
        return;
      }
      const sessionId = await startSessionFromRoutineId(userId, added.routineId);
      setActiveCoop({ code, sessionId, routineId: added.routineId });
      router.replace(`/workout/${sessionId}`);
    } catch {
      setJoinError("Couldn't join. Try again.");
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
  }

  return (
    <main className="flex flex-1 flex-col justify-end gap-4 px-4 pt-4 pb-6">
      <section aria-labelledby="coop-join-title" className="surface flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3.5">
          <Avatar
            username={host?.username ?? null}
            avatar={host?.avatar ?? null}
            className="h-14 w-14 text-2xl"
          />
          <div className="min-w-0">
            <h1
              id="coop-join-title"
              className="truncate text-[28px] leading-tight font-bold tracking-[-0.025em]"
            >
              {view.name}
            </h1>
            <p className="flex items-center gap-2 text-[16px] text-zinc-500 dark:text-zinc-400">
              <span className="truncate">{host?.isMe ? "You" : host?.username}</span>
              {live && (
                <span className="flex items-center gap-1.5 font-semibold text-done">
                  <span className="h-2 w-2 rounded-full bg-done" aria-hidden="true" />
                  Live
                </span>
              )}
            </p>
          </div>
        </div>

        <ul className="divide-y divide-zinc-900/[0.08] rounded-tile bg-zinc-100 px-4 dark:divide-white/[0.1] dark:bg-zinc-800">
          {(rows ?? []).map((row) => (
            <li
              key={row.key}
              className="flex min-h-[46px] items-center justify-between gap-3 text-[17px]"
            >
              <span className="truncate font-medium">{row.name}</span>
              <span className="shrink-0 text-[15px] text-zinc-500 tabular-nums dark:text-zinc-400">
                {row.weight !== null && (
                  <>
                    <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                      {row.weight}
                    </span>{" "}
                    {units}
                    {row.plan && " · "}
                  </>
                )}
                {row.plan}
              </span>
            </li>
          ))}
        </ul>

        {others.length > 0 && (
          <div className="flex items-center gap-2.5">
            <span className="flex -space-x-1.5">
              {others.map((member) => (
                <Avatar
                  key={member.userId}
                  username={member.username}
                  avatar={member.avatar}
                  className="h-[30px] w-[30px] text-sm ring-2 ring-white dark:ring-zinc-900"
                />
              ))}
            </span>
            <span className="truncate text-[16px] text-zinc-500 dark:text-zinc-400">
              {others.map((member) => member.username).join(", ")}
            </span>
          </div>
        )}

        {joinError && (
          <p role="alert" className="text-[15px] text-red-600 dark:text-red-400">
            {joinError}
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleJoin()}
          disabled={joining}
          className="press flex min-h-14 items-center justify-center rounded-full bg-accent px-4 text-[19px] font-semibold text-accent-foreground disabled:opacity-50"
        >
          {view.isMember ? "Back to the workout" : "Join"}
        </button>
      </section>
    </main>
  );
}
