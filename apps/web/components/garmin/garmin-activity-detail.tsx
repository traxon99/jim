"use client";

import { PAGE_BODY, PageHeader } from "@/components/page-header";
import { SETTINGS_GROUP } from "@/components/profile/settings-rows";
import { SkeletonBlock } from "@/components/skeleton";
import { db } from "@/lib/db/schema";
import {
  type GarminActivityFull,
  fetchGarminActivity,
  removeGarminActivityFromJim,
} from "@/lib/garmin/client-api";
import { type Load, patchGarminActivity } from "@/lib/garmin/use-garmin";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import {
  type DistanceUnit,
  GARMIN_KIND_LABELS,
  METERS_PER_UNIT,
  cardioMetricLabel,
  cardioProfile,
  distanceUnitFor,
  formatCardioMetric,
  garminSource,
  garminSplits,
  isGarminCardioKind,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AddLiftsButton, GarminKindTile, garminCardioStats } from "./garmin-activity-card";
import { HeartRateChart } from "./heart-rate-chart";
import { GarminCardHead, StatStrip } from "./stat-strip";

const HISTORY = { href: "/history", label: "History" } as const;
const DATE = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** History → a run, ride or other activity from Garmin (issue #966). */
export function GarminActivityDetail({ id, userId }: { id: string; userId: string }) {
  const [load, setLoad] = useState<Load<GarminActivityFull>>({ status: "loading" });
  const refresh = useCallback(async () => {
    setLoad({ status: "loading" });
    const result = await fetchGarminActivity(id);
    setLoad(result.ok ? { status: "ready", value: result.value } : { status: "error", ...result });
  }, [id]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (load.status !== "ready") {
    return (
      <main className="route-fade flex flex-1 flex-col" aria-busy={load.status === "loading"}>
        <PageHeader title="Garmin" back={HISTORY} />
        <div className={PAGE_BODY}>
          {load.status === "loading" ? (
            <div className="skeleton-delayed flex flex-col gap-5">
              <p className="sr-only">Loading…</p>
              <SkeletonBlock className="h-40 w-full rounded-card" />
              <SkeletonBlock className="h-64 w-full rounded-card" />
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
                {load.error}
              </p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="press min-h-11 rounded-full bg-zinc-900/[0.07] px-5 text-[15px] font-semibold dark:bg-white/[0.12]"
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </main>
    );
  }
  return <ActivityScreen activity={load.value} userId={userId} />;
}

function ActivityScreen({ activity, userId }: { activity: GarminActivityFull; userId: string }) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const unit = distanceUnitFor(settings.units);
  const { distance, time, metric } = garminCardioStats(activity, unit);
  const hero = distance ?? time;
  const source = garminSource(activity.deviceName);
  const stats = [
    ...(distance ? [time] : []),
    ...(metric ? [metric] : []),
    ...(activity.calories
      ? [{ label: "Calories", value: activity.calories.toLocaleString() }]
      : []),
  ];
  return (
    <main className="route-fade flex flex-1 flex-col">
      <PageHeader title={GARMIN_KIND_LABELS[activity.kind]} back={HISTORY} />
      <div className={PAGE_BODY}>
        <section className="surface allow-pwa-select flex flex-col p-4">
          <p className="flex items-center gap-3 text-sm text-zinc-500 tabular-nums dark:text-zinc-400">
            <GarminKindTile kind={activity.kind} />
            <span className="min-w-0">
              {DATE.format(activity.startedAt)} · {TIME.format(activity.startedAt)} · {source}
            </span>
          </p>
          <p className="mt-2.5 text-[44px] leading-tight font-extrabold tracking-[-0.02em] tabular-nums">
            {hero.value}
            {hero.unit && (
              <span className="ml-0.5 text-xl font-semibold tracking-normal text-zinc-500 dark:text-zinc-400">
                {hero.unit}
              </span>
            )}
          </p>
          {stats.length > 0 && <StatStrip stats={stats} />}
        </section>
        {activity.kind === "strength" && !activity.sessionId && (
          <AddLiftsButton
            activity={activity}
            userId={userId}
            className="press min-h-13 rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
          />
        )}
        {(activity.averageHeartRate !== null || activity.maxHeartRate !== null) && (
          <section className="surface allow-pwa-select p-4">
            <GarminCardHead title="Heart rate" source={source} />
            <StatStrip
              stats={[
                {
                  label: "Average",
                  value: activity.averageHeartRate?.toString() ?? null,
                  unit: "bpm",
                },
                { label: "Max", value: activity.maxHeartRate?.toString() ?? null, unit: "bpm" },
              ]}
            />
            <HeartRateChart samples={activity.samples ?? []} />
          </section>
        )}
        <Splits activity={activity} unit={unit} source={source} />
        <RemoveRow activity={activity} />
      </div>
    </main>
  );
}

/** Per mile or kilometre, for the sports people think of that way. */
function Splits({
  activity,
  unit,
  source,
}: {
  activity: GarminActivityFull;
  unit: DistanceUnit;
  source: string;
}) {
  if (!isGarminCardioKind(activity.kind)) return null;
  const profile = cardioProfile(activity.kind);
  if (profile.meters) return null;
  const metersPerSplit = METERS_PER_UNIT[unit];
  const splits = garminSplits(activity.samples ?? [], metersPerSplit);
  if (splits.length < 2) return null;
  const beats = splits.some((split) => split.averageHeartRate !== null);
  return (
    <section className="surface allow-pwa-select flex flex-col px-4 pt-4 pb-2">
      <GarminCardHead title="Splits" source={source} />
      <table className="mt-1.5 w-full table-fixed text-right tabular-nums">
        <thead>
          <tr className="h-6 text-[11.5px] tracking-[0.04em] text-zinc-500 uppercase">
            <th scope="col" className="text-left font-semibold">
              {unit === "km" ? "Km" : "Mile"}
            </th>
            <th scope="col" className="font-semibold">
              {profile.metric === "speed" ? cardioMetricLabel(profile, unit) : "Pace"}
            </th>
            {beats && (
              <th scope="col" className="font-semibold">
                Bpm
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {splits.map((split, index) => (
            <tr
              // biome-ignore lint/suspicious/noArrayIndexKey: splits are in order and never move
              key={index}
              className="h-9 border-t border-zinc-200/80 text-[15px] font-semibold dark:border-zinc-800"
            >
              <td className="text-left font-medium">
                {split.distance === 1 ? index + 1 : split.distance.toFixed(2)}
              </td>
              <td>
                {formatCardioMetric(
                  split.seconds / (split.distance * metersPerSplit),
                  unit,
                  profile,
                )}
              </td>
              {beats && <td>{split.averageHeartRate ?? "–"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function RemoveRow({ activity }: { activity: GarminActivityFull }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    if (busy || !confirm("Remove this from Jim? This can't be undone.")) return;
    setBusy(true);
    setError(null);
    try {
      const done = await removeGarminActivityFromJim(activity.id);
      if (!done.ok) {
        setError(done.error);
        return;
      }
      patchGarminActivity(activity.id, null);
      router.push("/history");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className={SETTINGS_GROUP}>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="min-h-12 w-full px-4 py-3 text-base font-semibold text-red-600 disabled:opacity-50 dark:text-red-400"
        >
          Remove from Jim
        </button>
      </div>
    </>
  );
}
