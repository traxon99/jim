"use client";

import { CARDIO_SPORT_ICON, CardioSportTile } from "@/components/cardio/cardio-sport";
import { ChevronRight, Dumbbell } from "@/components/icons/solar";
import { createWorkoutFromActivity } from "@/lib/garmin/add-lifts";
import type { GarminActivityItem } from "@/lib/garmin/client-api";
import { formatMinutes } from "@/lib/home/stats";
import {
  type DistanceUnit,
  GARMIN_KIND_LABELS,
  type GarminActivityKind,
  cardioDistanceUnitLabel,
  cardioDistanceValue,
  cardioMetricLabel,
  cardioMetricValue,
  cardioProfile,
  formatDuration,
  garminSource,
  isGarminCardioKind,
  metersToDistance,
} from "@jim/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { type GarminStat, StatStrip } from "./stat-strip";

/** The activity's sport on its soft tile; lifting and other gym work get the dumbbell. */
export function GarminKindTile({ kind }: { kind: GarminActivityKind }) {
  if (isGarminCardioKind(kind) && kind in CARDIO_SPORT_ICON) return <CardioSportTile kind={kind} />;
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.06] text-zinc-500 dark:bg-white/10"
    >
      <Dumbbell className="h-4 w-4" strokeWidth={2} />
    </span>
  );
}

/** Distance, time and pace in the sport's own units; time alone without a distance. */
export function garminCardioStats(
  activity: Pick<GarminActivityItem, "kind" | "distanceMeters" | "durationSeconds">,
  unit: DistanceUnit,
): { distance: GarminStat | null; time: GarminStat; metric: GarminStat | null } {
  const time = { label: "Time", value: formatDuration(activity.durationSeconds) };
  if (!isGarminCardioKind(activity.kind) || !activity.distanceMeters) {
    return { distance: null, time, metric: null };
  }
  const profile = cardioProfile(activity.kind);
  const distance = metersToDistance(activity.distanceMeters, unit);
  const value = cardioDistanceValue(distance, unit, profile);
  const metric = cardioMetricValue(activity.durationSeconds, distance, unit, profile);
  return {
    distance: value
      ? { label: "Distance", value, unit: cardioDistanceUnitLabel(profile, unit) }
      : null,
    time,
    metric: metric
      ? {
          label: profile.metric === "speed" ? "Speed" : "Pace",
          value: metric,
          unit: cardioMetricLabel(profile, unit),
        }
      : null,
  };
}

const CARD_DATE = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const TITLE = "truncate text-[17px] leading-tight font-semibold tracking-[-0.018em]";
const SUB = "truncate text-[13.5px] text-zinc-500 tabular-nums dark:text-zinc-400";

/** A Garmin activity among the workouts in History (issue #966). */
export function GarminActivityCard({
  activity,
  unit,
  userId,
}: {
  activity: GarminActivityItem;
  unit: DistanceUnit;
  userId: string;
}) {
  const href = `/history/garmin/${activity.id}`;
  if (activity.kind === "strength") {
    return (
      <div className="surface flex items-center gap-3 py-3 pr-3 pl-3.5">
        <Link href={href} data-ripple className="flex min-w-0 flex-1 items-center gap-3">
          <GarminKindTile kind={activity.kind} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={TITLE}>{GARMIN_KIND_LABELS.strength}</span>
            <span className={SUB}>
              {CARD_DATE.format(activity.startedAt)} ·{" "}
              {formatMinutes(activity.durationSeconds / 60)}
            </span>
            <span className={SUB}>{garminSource(activity.deviceName)}</span>
          </span>
        </Link>
        <AddLiftsButton activity={activity} userId={userId} />
      </div>
    );
  }
  const { distance, time, metric } = garminCardioStats(activity, unit);
  return (
    <Link href={href} data-ripple className="surface press flex flex-col px-3.5 pt-3 pb-3.5">
      <span className="flex items-center gap-3">
        <GarminKindTile kind={activity.kind} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={TITLE}>{GARMIN_KIND_LABELS[activity.kind]}</span>
          <span className={SUB}>
            {CARD_DATE.format(activity.startedAt)} · {garminSource(activity.deviceName)}
          </span>
        </span>
        <ChevronRight
          className="h-4 w-4 shrink-0 text-zinc-400"
          strokeWidth={2.25}
          aria-hidden="true"
        />
      </span>
      <StatStrip stats={[distance, time, metric].filter((stat) => stat !== null)} />
    </Link>
  );
}

/** Opens a new finished workout at the activity's time, ready for its sets. */
export function AddLiftsButton({
  activity,
  userId,
  className = "press min-h-11 shrink-0 rounded-control bg-zinc-900/[0.07] px-3.5 text-[15px] font-semibold disabled:opacity-50 dark:bg-white/[0.12]",
}: {
  activity: GarminActivityItem;
  userId: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function add() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      router.push(`/history/${await createWorkoutFromActivity(userId, activity)}?edit=1`);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return (
    <div className="flex shrink-0 flex-col items-stretch gap-1">
      <button type="button" onClick={() => void add()} disabled={busy} className={className}>
        Add lifts
      </button>
      {failed && (
        <p role="alert" className="text-center text-xs text-red-600 dark:text-red-400">
          Couldn’t add
        </p>
      )}
    </div>
  );
}
