import { Layers, Timer, Trophy } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { WindowPrPlate, windowPrLabel } from "@/components/workout/pr-badge";
import { SetRestTag, SetWorkTag } from "@/components/workout/rest-stats-line";
import type { SessionDetailExercise, SessionDetailSet } from "@/lib/history/session-detail-entries";
import { exerciseCardHref } from "@/lib/navigation/exercise-card";
import { setKindLabel, setNumberLabels } from "@/lib/sessions/set-kinds";
import { PR_KIND_LABELS } from "@/lib/workout/summary-exercises";
import { distanceUnitFor, formatTimedSet, summarizeSession } from "@jim/core";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The finished-workout screen's "Highlights" pieces (#956): a hero card with
 * the workout's volume, a strip of the records it set, and a set table per
 * lift (#958).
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
      .filter((set) => set.prKinds.length > 0 || set.windowPr != null)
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
            {set.windowPr && set.prKinds.length === 0 ? (
              <span className="flex h-5 items-center">
                <WindowPrPlate days={set.windowPr.days} size="lg" />
              </span>
            ) : (
              <Trophy className="h-5 w-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
            )}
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
              {set.prKinds.length > 0
                ? `${set.prKinds.map((kind) => PR_KIND_LABELS[kind] ?? kind).join(" · ")} PR`
                : set.windowPr
                  ? `${windowPrLabel(set.windowPr.days)} · ${PR_KIND_LABELS[set.windowPr.kind]}`
                  : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One lift's card (#958): its name (opens the exercise card) and volume, then
 * a Set | lb | Reps | RPE table. PR rows carry a gold chip; warm-ups show W in
 * the set disc and don't count toward the volume.
 */
export function LiftTableCard({
  group,
  units,
  backHref,
  showRpe,
  showRest,
  showWork,
  showTempo,
}: {
  group: SessionDetailExercise;
  units: "lb" | "kg";
  backHref: string;
  showRpe: boolean;
  showRest: boolean;
  showWork: boolean;
  showTempo: boolean;
}) {
  const labels = setNumberLabels(group.sets.map((set) => set.kind));
  // Warm-up exercises aren't training volume (LESSONS #395).
  const volume = group.isWarmup
    ? 0
    : summarizeSession(group.sets, new Date(0), new Date(0)).totalVolume;
  const weighted = group.sets.some((set) => set.weight != null && set.reps != null);
  const rpe = showRpe && group.sets.some((set) => set.rpe != null);
  const sub = [showTempo && group.tempo ? `Tempo ${group.tempo}` : null, group.notes]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="surface flex flex-col p-4">
      <div className="flex min-h-7 items-center gap-3">
        <Link
          href={exerciseCardHref(group.exerciseId, backHref)}
          className="min-w-0 flex-1 truncate text-[17px] font-bold tracking-[-0.01em]"
        >
          {group.exerciseName}
        </Link>
        {volume > 0 && (
          <span className="shrink-0 text-[13px] text-zinc-500 tabular-nums">
            {Math.round(volume).toLocaleString()} {units}
          </span>
        )}
      </div>
      {sub && <p className="mt-0.5 text-xs text-zinc-500">{sub}</p>}
      <table className="allow-pwa-select mt-1.5 w-full table-fixed text-left tabular-nums">
        <thead>
          <tr className="h-6 text-[11.5px] font-semibold tracking-[0.04em] text-zinc-500 uppercase">
            <th scope="col" className="w-[34px] font-semibold">
              Set
            </th>
            {weighted ? (
              <>
                <th scope="col" className="font-semibold">
                  {units}
                </th>
                <th scope="col" className="font-semibold">
                  Reps
                </th>
              </>
            ) : (
              <th scope="col" colSpan={2} className="font-semibold">
                <span className="sr-only">Result</span>
              </th>
            )}
            {rpe && (
              <th scope="col" className="font-semibold">
                RPE
              </th>
            )}
            <th scope="col" className="w-[84px]">
              <span className="sr-only">Notes</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {group.sets.map((set, index) => {
            const both = set.weight != null && set.reps != null;
            const special = set.kind !== "working" && set.kind !== "warmup";
            const tags =
              (showWork && set.workSeconds != null) || (showRest && set.restSeconds != null);
            return (
              <tr
                key={set.id}
                className="border-t border-zinc-200/80 text-base font-medium dark:border-zinc-800"
              >
                <td className="h-10 py-1">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[12.5px] font-bold ${
                      set.kind === "warmup"
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        : "bg-zinc-500/12 text-zinc-500 dark:bg-zinc-500/24"
                    }`}
                    aria-label={set.kind === "warmup" ? "Warm-up set" : `Set ${labels[index]}`}
                  >
                    {labels[index]}
                  </span>
                </td>
                {both ? (
                  <>
                    <td>{set.weight?.toLocaleString()}</td>
                    <td>{set.reps}</td>
                  </>
                ) : (
                  <td colSpan={2}>{setValueText(set, units)}</td>
                )}
                {rpe && <td className="text-zinc-500">{set.rpe ?? ""}</td>}
                <td className="py-1">
                  <span className="flex flex-wrap items-center justify-end gap-1">
                    {set.prKinds.length > 0 && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-amber-100 pr-2 pl-1.5 text-xs font-bold text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                        <Trophy className="h-3.5 w-3.5" aria-label="PR" />
                        {set.prKinds.map((kind) => PR_KIND_LABELS[kind] ?? kind).join(" · ")}
                      </span>
                    )}
                    {set.prKinds.length === 0 && set.windowPr && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-amber-100 pr-2 pl-1.5 text-xs font-bold text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                        <WindowPrPlate days={set.windowPr.days} />
                        {PR_KIND_LABELS[set.windowPr.kind]}
                      </span>
                    )}
                    {special && (
                      <span className="rounded-full bg-zinc-500/12 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-500/24 dark:text-zinc-400">
                        {setKindLabel(set.kind)}
                      </span>
                    )}
                    {tags && (
                      <span className="flex flex-col items-end leading-tight">
                        {showWork && <SetWorkTag set={set} />}
                        {showRest && <SetRestTag set={set} />}
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
