"use client";

import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { FloatingCard } from "@/components/floating-card";
import { SheetClose } from "@/components/garmin/sheet-close";
import { Check, ChevronRight, HeartPulse, Loader2, RotateCw } from "@/components/icons/solar";
import { IconTile, SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SkeletonBlock } from "@/components/skeleton";
import type { SessionRow, SetRow } from "@/lib/db/schema";
import {
  type GarminActivityFull,
  type GarminActivityItem,
  setGarminActivitySession,
} from "@/lib/garmin/client-api";
import {
  patchGarminActivity,
  useGarminActivities,
  useGarminConnection,
  useGarminWorkout,
} from "@/lib/garmin/use-garmin";
import type { SessionDetailExercise } from "@/lib/history/session-detail-entries";
import {
  GARMIN_KIND_LABELS,
  dateKey,
  garminSource,
  heartRateByLift,
  resolveCurrentRows,
  setsLoggedLive,
} from "@jim/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { GarminKindTile } from "./garmin-activity-card";
import { HeartRateChart } from "./heart-rate-chart";
import { GarminCardHead, type GarminStat, StatStrip } from "./stat-strip";

/** Average, Max and Calories; undefined values show as skeletons. */
function heartRateStats(
  activity:
    | Pick<GarminActivityItem, "averageHeartRate" | "maxHeartRate" | "calories">
    | null
    | undefined,
): GarminStat[] {
  const text = (value: number | null | undefined) =>
    activity === undefined ? undefined : value == null ? null : value.toLocaleString();
  return [
    { label: "Average", value: text(activity?.averageHeartRate), unit: "bpm" },
    { label: "Max", value: text(activity?.maxHeartRate), unit: "bpm" },
    { label: "Calories", value: text(activity?.calories) },
  ];
}

/** The band syncs through Garmin Connect, so its data lands a little after the workout. */
const POLL_MS = 10_000;
const MAX_POLLS = 12;

/**
 * Heart rate on the finish screen (issue #966). The card holds its place from
 * the start, so nothing jumps when the numbers land.
 */
export function FinishHeartRate({ session }: { session: SessionRow }) {
  const connection = useGarminConnection();
  const on =
    connection.status === "ready" &&
    connection.value.connected &&
    connection.value.workoutHeartRate;
  const { load, refresh } = useGarminWorkout(session.id, on);
  const [polls, setPolls] = useState(0);
  const activity = load.status === "ready" ? load.value.activity : null;
  const waiting = on && !activity && polls < MAX_POLLS;

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setPolls(polls + 1);
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, polls, refresh]);

  // Back from Garmin Connect, where they may just have synced: look right away.
  useEffect(() => {
    if (!on || activity) return;
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      setPolls(0);
      void refresh();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [on, activity, refresh]);

  if (connection.status !== "ready" || !on) return null;
  return (
    <section className="surface allow-pwa-select p-4" aria-busy={waiting}>
      <GarminCardHead
        title="Heart rate"
        source={garminSource(activity?.deviceName ?? connection.value.deviceName)}
        end={
          activity ? (
            <HeartPulse className="h-6 w-6 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          ) : waiting ? (
            <output>
              <Loader2
                className="h-[22px] w-[22px] text-zinc-400 motion-safe:animate-spin"
                aria-hidden="true"
              />
              <span className="sr-only">Waiting for Garmin</span>
            </output>
          ) : (
            <button
              type="button"
              aria-label="Check Garmin again"
              onClick={() => {
                setPolls(0);
                void refresh();
              }}
              className="press -my-2 -mr-2 flex h-11 w-11 items-center justify-center rounded-full"
            >
              <RotateCw className="h-[22px] w-[22px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )
        }
      />
      <StatStrip stats={heartRateStats(activity ?? (waiting ? undefined : null))} />
    </section>
  );
}

/**
 * A finished workout's heart rate in History: the numbers, the chart split by
 * lift, and each lift's average and peak. Without a match, a row to pick the
 * Garmin activity by hand.
 */
export function WorkoutHeartRate({
  session,
  title,
  groups,
  rawSets,
  userId,
}: {
  session: SessionRow;
  title: string;
  groups: readonly SessionDetailExercise[];
  rawSets: readonly SetRow[];
  userId: string;
}) {
  const connection = useGarminConnection();
  // Data kept after a disconnect still shows; it's hidden only by its switch.
  const enabled =
    connection.status === "ready" &&
    connection.value.hasActivities &&
    (!connection.value.connected || connection.value.workoutHeartRate);
  const { load, refresh } = useGarminWorkout(session.id, enabled);
  const known = useGarminActivities().some((item) => item.sessionId === session.id);
  const [picking, setPicking] = useState(false);

  if (!enabled) return null;
  if (load.status !== "ready") {
    // Only a workout that has heart rate holds a space for it.
    if (!known) return null;
    return load.status === "loading" ? (
      <SkeletonBlock className="h-72 w-full rounded-card" />
    ) : (
      <section className="surface flex items-center justify-between gap-3 p-4">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {load.error}
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="press min-h-11 shrink-0 rounded-control bg-zinc-900/[0.07] px-4 text-[15px] font-semibold dark:bg-white/[0.12]"
        >
          Try again
        </button>
      </section>
    );
  }
  const { activity, candidates } = load.value;
  if (activity) {
    return (
      <HeartRateCard
        activity={activity}
        session={session}
        groups={groups}
        rawSets={rawSets}
        userId={userId}
        onRemoved={refresh}
      />
    );
  }
  const day = dateKey(session.startedAt);
  const sameDay = candidates.filter((item) => dateKey(item.startedAt) === day);
  if (sameDay.length === 0) return null;
  return (
    <>
      <div className={SETTINGS_GROUP}>
        <button
          type="button"
          onClick={() => setPicking(true)}
          className={`${SETTINGS_ROW} w-full text-left`}
        >
          <IconTile icon={HeartPulse} className="bg-zinc-800 dark:bg-zinc-700" />
          <span className="min-w-0 flex-1 font-medium">Add heart rate</span>
          <span className="text-[15px] text-zinc-500 dark:text-zinc-400">Garmin</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
        </button>
      </div>
      {picking && (
        <PickActivitySheet
          session={session}
          title={title}
          candidates={sameDay}
          onClose={() => setPicking(false)}
          onAdded={refresh}
        />
      )}
    </>
  );
}

function HeartRateCard({
  activity,
  session,
  groups,
  rawSets,
  userId,
  onRemoved,
}: {
  activity: GarminActivityFull;
  session: SessionRow;
  groups: readonly SessionDetailExercise[];
  rawSets: readonly SetRow[];
  userId: string;
  onRemoved: () => Promise<void>;
}) {
  const samples = activity.samples ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { lifts, bands, numbers } = useMemo(() => {
    const sets = setsLoggedLive(
      resolveCurrentRows(rawSets).filter((set) => !set.deletedAt),
      rawSets,
    );
    const split = heartRateByLift(
      activity.samples ?? [],
      activity.startedAt,
      session.startedAt,
      sets.map((set) => ({ key: set.sessionExerciseId, completedAt: set.completedAt })),
    );
    const byKey = new Map(split.lifts.map((lift) => [lift.key, lift]));
    const rows = groups.flatMap((group) => {
      const lift = byKey.get(group.sessionExerciseId);
      return lift ? [{ ...lift, group }] : [];
    });
    return {
      lifts: rows,
      bands: split.bands,
      numbers: new Map(rows.map((row, index) => [row.key, index + 1])),
    };
  }, [activity, session.startedAt, rawSets, groups]);

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await setGarminActivitySession(activity.id, null);
      if (!done.ok) {
        setError(done.error);
        return;
      }
      patchGarminActivity(activity.id, { sessionId: null });
      await onRemoved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface allow-pwa-select flex flex-col p-4">
      <GarminCardHead
        title="Heart rate"
        source={garminSource(activity.deviceName)}
        end={
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy}
            className="-my-2 -mr-2 min-h-11 px-2 text-[15px] font-medium text-zinc-500 disabled:opacity-50 dark:text-zinc-400"
          >
            Remove
          </button>
        }
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <StatStrip stats={heartRateStats(activity)} />
      <HeartRateChart samples={samples} bands={bands} numbers={numbers} />
      {lifts.length > 0 && (
        <table className="mt-1.5 -mb-2 w-full table-fixed text-left tabular-nums">
          <thead>
            <tr className="h-6 text-[11.5px] tracking-[0.04em] text-zinc-500 uppercase">
              <th scope="col" className="font-semibold">
                Lift
              </th>
              <th scope="col" className="w-14 text-right font-semibold">
                Avg
              </th>
              <th scope="col" className="w-14 text-right font-semibold">
                Max
              </th>
            </tr>
          </thead>
          <tbody>
            {lifts.map(({ key, average, max, group }, index) => (
              <tr
                key={key}
                className="border-t border-zinc-200/80 text-[15px] font-semibold dark:border-zinc-800"
              >
                <td className="h-10 py-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-zinc-500/12 text-[11px] font-bold text-zinc-500 dark:bg-zinc-500/24 dark:text-zinc-400"
                    >
                      {index + 1}
                    </span>
                    <ExerciseNameButton
                      exerciseId={group.exerciseId}
                      userId={userId}
                      className="truncate font-medium"
                    >
                      {group.exerciseName}
                    </ExerciseNameButton>
                  </span>
                </td>
                <td className="text-right">{average}</td>
                <td className="text-right">{max}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const SHEET_DATE = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function PickActivitySheet({
  session,
  title,
  candidates,
  onClose,
  onAdded,
}: {
  session: SessionRow;
  title: string;
  candidates: readonly GarminActivityItem[];
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  // The one nearest in time to the workout is the likeliest.
  const [pickedId, setPickedId] = useState(() => {
    const away = (item: GarminActivityItem) =>
      Math.abs(item.startedAt.getTime() - session.startedAt.getTime());
    return [...candidates].sort((a, b) => away(a) - away(b))[0]?.id;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  async function add(close: () => void) {
    if (!pickedId || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await setGarminActivitySession(pickedId, session.id);
      if (!done.ok) {
        setError(done.error);
        return;
      }
      patchGarminActivity(pickedId, { sessionId: session.id });
      await onAdded();
      close();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const device = candidates.find((item) => item.deviceName)?.deviceName;
  return (
    <FloatingCard labelledBy="add-heart-rate-title" onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex min-h-0 flex-col gap-4 p-[18px]">
          <div className="flex touch-none items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="add-heart-rate-title"
                className="text-[22px] leading-tight font-bold tracking-[-0.02em]"
              >
                Add heart rate
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {garminSource(device)} · {SHEET_DATE.format(session.startedAt)}
              </p>
            </div>
            <SheetClose onClick={close} />
          </div>
          <ul className="flex min-h-0 flex-col divide-y divide-zinc-900/[0.08] overflow-y-auto overscroll-contain rounded-[20px] bg-zinc-100 dark:divide-white/[0.1] dark:bg-zinc-800">
            {candidates.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={item.id === pickedId}
                  onClick={() => setPickedId(item.id)}
                  className="flex min-h-[62px] w-full items-center gap-3 px-4 py-2 text-left"
                >
                  <GarminKindTile kind={item.kind} />
                  <span className="flex min-w-0 flex-1 flex-col text-base font-medium">
                    {GARMIN_KIND_LABELS[item.kind]}
                    <span className="truncate text-sm font-normal text-zinc-500 tabular-nums dark:text-zinc-400">
                      {[
                        TIME.format(item.startedAt),
                        `${Math.round(item.durationSeconds / 60)} min`,
                        ...(item.averageHeartRate ? [`${item.averageHeartRate} bpm`] : []),
                      ].join(" · ")}
                    </span>
                  </span>
                  {item.id === pickedId && (
                    <Check className="h-[22px] w-[22px] shrink-0" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={busy || !pickedId}
            onClick={() => void add(close)}
            className="press min-h-13 shrink-0 truncate rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
          >
            Add to {title}
          </button>
        </div>
      )}
    </FloatingCard>
  );
}
