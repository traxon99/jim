import { Layers, Timer, Trophy } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SetRestTag, SetWorkTag } from "@/components/workout/rest-stats-line";
import type { SessionDetailExercise, SessionDetailSet } from "@/lib/history/session-detail-entries";
import { exerciseCardHref } from "@/lib/navigation/exercise-card";
import { setKindLabel } from "@/lib/sessions/set-kinds";
import { PR_KIND_LABELS } from "@/lib/workout/summary-exercises";
import { distanceUnitFor, formatTimedSet } from "@jim/core";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The finished-workout screen's "Highlights" pieces (#956): a hero card with
 * the workout's volume, a strip of the records it set, and each lift's sets
 * as chips.
 */

/** "225 × 5", "12 reps" or a cardio set's time and distance. */
export function setValueText(set: SessionDetailSet, units: "lb" | "kg"): string {
  if (set.weight != null && set.reps != null) return `${set.weight.toLocaleString()} × ${set.reps}`;
  if (set.reps != null) return `${set.reps} reps`;
  return formatTimedSet(set, distanceUnitFor(units)) ?? "—";
}

export function SessionHero({
  meta,
  glow,
  volume,
  units,
  minutes,
  sets,
  prs,
  actions,
}: {
  meta: ReactNode;
  glow?: ReactNode;
  volume: number;
  units: "lb" | "kg";
  minutes: number;
  sets: number;
  prs: number;
  actions?: ReactNode;
}) {
  return (
    <section className="surface relative overflow-hidden p-4">
      {glow}
      <div className="relative flex flex-col">
        <div className="flex min-w-0 items-center gap-2 text-sm text-zinc-500">{meta}</div>
        <p className="mt-2.5 text-[44px] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
          {Math.round(volume).toLocaleString()}
          <span className="ml-1 text-xl font-bold tracking-normal text-zinc-500">{units}</span>
        </p>
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[15px] font-medium text-zinc-500 tabular-nums">
          <div className="flex items-center gap-1.5">
            <dt>
              <Timer className="h-4 w-4" aria-label="Duration" />
            </dt>
            <dd>{minutes} min</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <dt>
              <Layers className="h-4 w-4" aria-label="Sets" />
            </dt>
            <dd>
              {sets} {sets === 1 ? "set" : "sets"}
            </dd>
          </div>
          {prs > 0 && (
            <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
              <dt>
                <Trophy className="h-4 w-4" aria-label="Personal records" />
              </dt>
              <dd>
                {prs} {prs === 1 ? "PR" : "PRs"}
              </dd>
            </div>
          )}
        </dl>
        {actions && <div className="mt-4 flex gap-2">{actions}</div>}
      </div>
    </section>
  );
}

/** A grey action button inside the hero card (control radius, #935). */
export const HERO_ACTION =
  "press flex min-h-11 flex-1 items-center justify-center gap-2 rounded-control bg-zinc-500/12 px-3 text-[15px] font-semibold text-zinc-950 dark:bg-zinc-500/24 dark:text-zinc-50";

/** One card per set that beat a record, in workout order; nothing when none did. */
export function RecordsStrip({
  groups,
  units,
  backHref,
}: {
  groups: readonly SessionDetailExercise[];
  units: "lb" | "kg";
  /** Where the exercise card's back button returns, e.g. `/history/<id>`. */
  backHref: string;
}) {
  const records = groups.flatMap((group) =>
    group.sets
      .filter((set) => set.prKinds.length > 0)
      .map((set) => ({ set, name: group.exerciseName, exerciseId: group.exerciseId })),
  );
  if (records.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className={`px-1 ${SECTION_LABEL}`}>Records</h2>
      <ul className="-mx-4 flex min-w-0 snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto px-4 [scrollbar-width:none]">
        {records.map(({ set, name, exerciseId }) => (
          <li
            key={set.id}
            className="surface flex w-[136px] shrink-0 snap-start flex-col p-3 [--surface-radius:var(--radius-tile)]"
          >
            <Trophy className="h-5 w-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
            <Link
              href={exerciseCardHref(exerciseId, backHref)}
              className="mt-1.5 min-w-0 truncate text-sm font-semibold"
            >
              {name}
            </Link>
            <span className="text-[19px] font-extrabold tracking-[-0.01em] tabular-nums">
              {setValueText(set, units)}
            </span>
            <span className="truncate text-xs font-bold text-amber-700 dark:text-amber-300">
              {set.prKinds.map((kind) => PR_KIND_LABELS[kind] ?? kind).join(" · ")} PR
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A set as a chip: warm-ups marked W, PR sets gold, other kinds named. */
export function SetChip({
  set,
  units,
  showRpe,
  showRest,
  showWork,
}: {
  set: SessionDetailSet;
  units: "lb" | "kg";
  showRpe: boolean;
  showRest: boolean;
  showWork: boolean;
}) {
  const pr = set.prKinds.length > 0;
  const special = set.kind !== "working" && set.kind !== "warmup";
  return (
    <li
      className={`flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold tabular-nums ${
        pr
          ? "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300"
          : "bg-zinc-500/12 dark:bg-zinc-500/24"
      }`}
    >
      {pr && (
        <Trophy
          className="h-3.5 w-3.5"
          aria-label={`PR · ${set.prKinds.map((kind) => PR_KIND_LABELS[kind] ?? kind).join(", ")}`}
        />
      )}
      {set.kind === "warmup" && (
        <span aria-label="Warm-up set" className="font-bold text-amber-500 dark:text-amber-400">
          W
        </span>
      )}
      <span>{setValueText(set, units)}</span>
      {showRpe && set.rpe != null && (
        <span className="text-xs font-medium opacity-70">@{set.rpe}</span>
      )}
      {special && <span className="text-xs font-medium opacity-70">{setKindLabel(set.kind)}</span>}
      {showWork && <SetWorkTag set={set} />}
      {showRest && <SetRestTag set={set} />}
    </li>
  );
}
