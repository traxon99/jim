import { CardioSportTile } from "@/components/cardio/cardio-sport";
import { ChevronRight } from "@/components/icons/solar";
import type { SessionDetailExercise } from "@/lib/history/session-detail-entries";
import { exerciseCardHref } from "@/lib/navigation/exercise-card";
import {
  type CardioKind,
  type DistanceUnit,
  cardioMetricLabel,
  cardioMetricValue,
  cardioProfile,
  formatCardioSetFor,
  formatCardioTotal,
} from "@jim/core";
import Link from "next/link";

/**
 * One cardio exercise of a finished workout (issue #1040): its sport, name
 * and totals, then a row per set when there was more than one.
 */
export function CardioDetailCard({
  group,
  kind,
  unit,
  backHref,
}: {
  group: SessionDetailExercise;
  kind: CardioKind;
  unit: DistanceUnit;
  backHref: string;
}) {
  const profile = cardioProfile(kind);
  const withMetric = (set: SessionDetailExercise["sets"][number]) => {
    const metric = cardioMetricValue(set.durationSeconds, set.distance, unit, profile);
    const label = cardioMetricLabel(profile, unit);
    return metric ? `${metric} ${label}` : null;
  };
  const only = group.sets.length === 1 ? group.sets[0] : undefined;
  const total = [
    formatCardioTotal(group.sets, kind, unit),
    only ? withMetric(only) : null,
    group.notes,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="surface flex flex-col p-4">
      <Link
        href={exerciseCardHref(group.exerciseId, backHref)}
        className="flex min-h-11 items-center gap-3"
      >
        <CardioSportTile kind={kind} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[17px] leading-tight font-bold tracking-[-0.01em]">
            {group.exerciseName}
          </span>
          <span className="truncate text-sm text-zinc-500 tabular-nums">{total}</span>
        </span>
        <ChevronRight
          className="h-4 w-4 shrink-0 text-zinc-400"
          strokeWidth={2.25}
          aria-hidden="true"
        />
      </Link>
      {!only && (
        <ol
          aria-label={`${profile.setLabel}s`}
          className="allow-pwa-select mt-2 flex flex-col tabular-nums"
        >
          {group.sets.map((set, index) => (
            <li
              key={set.id}
              className="flex min-h-10 items-center gap-3 border-t border-zinc-200/80 text-base font-medium dark:border-zinc-800"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-500/12 text-[12.5px] font-bold text-zinc-500 dark:bg-zinc-500/24">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {formatCardioSetFor(set, unit, profile)}
              </span>
              <span className="shrink-0 text-zinc-500">{withMetric(set)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
