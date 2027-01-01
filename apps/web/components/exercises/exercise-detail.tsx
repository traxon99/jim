"use client";

import {
  BodyMap,
  MuscleSwatches,
  TargetSwatches,
  muscleSummary,
} from "@/components/exercises/body-map";
import { ExercisePreferenceControl } from "@/components/exercises/exercise-preference-control";
import { MachineWeights } from "@/components/exercises/machine-weights";
import { FloatingCard } from "@/components/floating-card";
import { LiftLeaderboard } from "@/components/friends/lift-leaderboard";
import { OneRepMaxChart } from "@/components/history/one-rep-max-chart";
import { predictionDetail } from "@/components/history/predicted-one-rep-max-stat";
import { CloseButton } from "@/components/icon-button";
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  MapPin,
  Pencil,
  Play,
  Star,
  Trophy,
} from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { RestStatsLine } from "@/components/workout/rest-stats-line";
import { db } from "@/lib/db/schema";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { showsMachineWeights, showsMuscleDetail, showsRestStats } from "@/lib/settings/features";
import {
  PULLEY_LABELS,
  bodyMapView,
  buildCardioRecordBook,
  cardioKindOf,
  cardioProfile,
  cardioRecordLabel,
  cardioRecordOrder,
  countVisiblePrs,
  deletedSessionExerciseIds,
  distanceUnitFor,
  estimatedOneRepMaxSeries,
  exerciseDemo,
  exerciseDisplayName,
  exerciseHeading,
  exerciseMuscleShading,
  exerciseSurfaceShading,
  exerciseTargetLabels,
  formatCardioRecordValue,
  formatTimedSet,
  groupExerciseWorkouts,
  isCardioExercise,
  isWarmupExercise,
  machineName,
  oneRepMaxGain,
  predictOneRepMaxNow,
  predictedOneRepMaxSeries,
  repsAtWeightExerciseIds,
  resolveCurrentRows,
  setRunsLine,
  warmupFrequency,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";

type Tab = "progress" | "history" | "howto";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "progress", label: "Progress" },
  { id: "history", label: "History" },
  { id: "howto", label: "How-to" },
];

const shortDate = (date: Date) =>
  date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

/**
 * An exercise's card (#1032): a short title over its details, then Progress
 * (e1RM, last time, friends), History (one row per workout) and How-to
 * (muscles, demo, preference, steps) tabs on the grouped grey.
 *
 * `onClose` opens the card in place (e.g. over an active workout, issue
 * #301) instead of as the /exercises/[id] route: closing calls it rather than
 * navigating back to the Exercises tab, and the Edit link and workout links
 * are hidden so a tap can't navigate away mid-workout.
 */
export function ExerciseDetail({
  id,
  userId,
  onClose,
  returnTo,
}: {
  id: string;
  userId: string;
  onClose?: () => void;
  /** Where the card was opened from (`?from=`, #525); closing goes back there. */
  returnTo?: string;
}) {
  const router = useRouter();
  const closeToList = onClose ?? (() => router.push(returnTo ?? "/exercises"));
  const titleId = useId();
  const exercise = useLiveQuery(() => db.exercises.get(id), [id]);
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const showRest = showsRestStats(settings);
  const muscleDetail = showsMuscleDetail(settings);
  // The machine's gym (issue #451); a deleted gym reads as none.
  const gym = useLiveQuery(async () => {
    const gymId = exercise?.gymId;
    if (!gymId) return null;
    const row = await db.gyms.get(gymId);
    return row && !row.deletedAt ? row : null;
  }, [exercise?.gymId]);
  const distanceUnit = distanceUnitFor(settings.units);

  // Every current (non-superseded, non-deleted) set logged against this
  // exercise, most recent first, paired with which session it belongs to
  // (estimatedOneRepMaxSeries needs that to plot one point per session).
  // Sets from a deleted workout, or an exercise removed from one, don't
  // count (issue #200).
  const resolvedSets = useLiveQuery(async () => {
    const allSessionExercises = await db.sessionExercises.where("exerciseId").equals(id).toArray();
    const sessions = await db.sessions.bulkGet([
      ...new Set(allSessionExercises.map((se) => se.sessionId)),
    ]);
    const deleted = deletedSessionExerciseIds(
      sessions.filter((session) => session != null),
      allSessionExercises,
    );
    const sessionExercises = allSessionExercises.filter((se) => !deleted.has(se.id));
    if (sessionExercises.length === 0) return [];

    const sessionIdBySessionExerciseId = new Map(
      sessionExercises.map((se) => [se.id, se.sessionId]),
    );
    const sessionById = new Map(sessions.flatMap((s) => (s ? [[s.id, s] as const] : [])));
    const allSets = await db.sets
      .where("sessionExerciseId")
      .anyOf(sessionExercises.map((se) => se.id))
      .toArray();

    return resolveCurrentRows(allSets)
      .filter((set) => !set.deletedAt)
      .map((set) => {
        const sessionId =
          sessionIdBySessionExerciseId.get(set.sessionExerciseId) ?? set.sessionExerciseId;
        const session = sessionById.get(sessionId);
        return {
          ...set,
          sessionId,
          gymId: session?.gymId ?? null,
          sessionEnded: session?.endedAt != null,
        };
      })
      .sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime());
  }, [id]);

  // Every workout's sets under one row (#1032), newest first, sets in the
  // order they were done.
  const workouts = useMemo(
    () =>
      resolvedSets
        ? groupExerciseWorkouts(
            resolvedSets.map((set) => ({
              ...set,
              // Numeric columns come back as "195.00" (issue #333).
              weight: set.weight == null ? null : Number(set.weight),
            })),
          )
        : undefined,
    [resolvedSets],
  );
  const [chosenTab, setTab] = useState<Tab | null>(null);

  // PR rows for this exercise, so a History row's chip matches the workout
  // page's badges (countVisiblePrs, #510).
  const personalRecords = useLiveQuery(
    () => db.personalRecords.where("exerciseId").equals(id).toArray(),
    [id],
  );

  const oneRepMaxSets = useMemo(
    () =>
      (resolvedSets ?? []).map((set) => ({
        sessionId: set.sessionId,
        completedAt: set.completedAt,
        weight: set.weight == null ? null : Number(set.weight),
        reps: set.reps,
        rpe: set.rpe == null ? null : Number(set.rpe),
        kind: set.kind,
      })),
    [resolvedSets],
  );
  const oneRepMaxPoints = useMemo(() => estimatedOneRepMaxSeries(oneRepMaxSets), [oneRepMaxSets]);
  // The daily line stays as it was; the prediction (issue #713) sits beside it.
  const predictedPoints = useMemo(() => predictedOneRepMaxSeries(oneRepMaxSets), [oneRepMaxSets]);
  const today = useToday();
  const prediction = useMemo(
    () => predictOneRepMaxNow(oneRepMaxSets, today),
    [oneRepMaxSets, today],
  );

  const frequency = useMemo(() => warmupFrequency(resolvedSets ?? [], new Date()), [resolvedSets]);
  // Every record this kind of cardio keeps (issue #872): standard distances,
  // then the longest and fastest, each with the day it was set.
  const cardioRecords = useMemo(() => {
    if (!exercise || !isCardioExercise(exercise) || !resolvedSets) return [];
    const kind = cardioKindOf(exercise);
    const profile = cardioProfile(kind);
    const tracksDistance =
      exercise.trackingType === "distance" || exercise.trackingType === "distance_time";
    const book = buildCardioRecordBook(
      resolvedSets.map((set) => ({
        id: set.id,
        groupId: set.sessionExerciseId,
        completedAt: set.completedAt,
        distance: set.distance,
        durationSeconds: set.durationSeconds,
      })),
      kind,
      distanceUnit,
      tracksDistance,
    );
    return cardioRecordOrder(kind, tracksDistance).flatMap((id) => {
      const best = book.bests.get(id);
      if (!best) return [];
      return [
        {
          id,
          label: cardioRecordLabel(id, profile),
          value: formatCardioRecordValue(id, best.value, distanceUnit, profile),
          achievedAt: best.achievedAt,
        },
      ];
    });
  }, [exercise, resolvedSets, distanceUnit]);

  if (exercise === undefined) {
    return null;
  }

  if (exercise === null) {
    return (
      <FloatingCard labelledBy={titleId} onClose={closeToList}>
        {(close) => (
          <div className="flex items-center justify-between gap-2 p-4">
            <h1 id={titleId} className="text-xl font-semibold">
              Exercise not found
            </h1>
            <CloseButton onClick={close} label={onClose ? "Close" : "Back to exercises"} />
          </div>
        )}
      </FloatingCard>
    );
  }

  const canEdit = !onClose && (exercise.ownerId === null || exercise.ownerId === userId);
  const isWarmup = isWarmupExercise(exercise);
  const isCardio = isCardioExercise(exercise);
  const hasMuscles = exercise.primaryMuscles.length + exercise.secondaryMuscles.length > 0;
  const shading = exerciseMuscleShading(exercise);
  const targetLabels = exerciseTargetLabels(exercise);
  // Rows synced before the column existed have no videoUrl at all.
  const demo = exerciseDemo({ name: exercise.name, videoUrl: exercise.videoUrl ?? null });
  const machine = machineName(exercise);
  const pulley = exercise.pulleyType ? PULLEY_LABELS[exercise.pulleyType] : null;
  const heading = exerciseHeading({
    name: exerciseDisplayName(exercise),
    equipment: exercise.equipment,
    primaryMuscles: exercise.primaryMuscles,
  });
  const details = [isWarmup ? "Warm-up" : null, isCardio ? "Cardio" : null, ...heading.details]
    .filter((detail): detail is string => Boolean(detail))
    .join(" · ");
  const lifted = !isWarmup && !isCardio;
  const hasHistory = (workouts?.length ?? 0) > 0;
  // A lift nobody has logged opens on how to do it.
  const tab: Tab = chosenTab ?? (hasHistory ? "progress" : "howto");
  const units = settings.units;
  const latest = oneRepMaxPoints.at(-1);
  const gain = oneRepMaxGain(oneRepMaxPoints);
  const lastWorkout = workouts?.[0];
  const bestSet = oneRepMaxPoints.reduce<(typeof oneRepMaxPoints)[number] | null>(
    (best, point) => (!best || point.estimatedOneRepMax > best.estimatedOneRepMax ? point : best),
    null,
  );

  const repsExerciseIds = repsAtWeightExerciseIds([exercise]);
  const hasPr = (workout: NonNullable<typeof lastWorkout>) =>
    countVisiblePrs(
      personalRecords ?? [],
      new Set(workout.sets.map((set) => set.id)),
      repsExerciseIds,
    ) > 0;
  // Working sets count 1, 2, 3 after any warm-ups ("W").
  const lastSetLabels = (() => {
    let working = 0;
    return (lastWorkout?.sets ?? []).map((set) =>
      set.kind === "warmup" ? "W" : String(++working),
    );
  })();

  function setLine(set: NonNullable<typeof lastWorkout>["sets"][number]): string {
    if (set.weight != null && set.reps != null) return `${set.weight} × ${set.reps}`;
    if (set.reps != null) return `${set.reps} reps`;
    return formatTimedSet(set, distanceUnit) ?? "—";
  }

  function workoutLine(workout: NonNullable<typeof lastWorkout>): string {
    // Warm-ups stay out of the line unless they're all there is.
    const working = workout.sets.filter((set) => set.kind !== "warmup");
    const shown = working.length > 0 ? working : workout.sets;
    return setRunsLine(shown) ?? shown.map(setLine).join(", ");
  }

  const progress = (
    <>
      {lifted && latest && (
        <section className="surface p-4" aria-label="Estimated 1RM">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[13px] font-semibold text-zinc-500 dark:text-zinc-400">e1RM</p>
              <p className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-[44px] leading-none font-bold tracking-[-0.035em] tabular-nums">
                  {Math.round(latest.estimatedOneRepMax).toLocaleString()}
                </span>
                <span className="text-lg font-semibold text-zinc-500 dark:text-zinc-400">
                  {units}
                </span>
              </p>
            </div>
            {gain !== null && Math.round(gain) > 0 && (
              <span className="mt-6 flex h-6 items-center gap-0.5 rounded-full bg-green-500/[0.12] px-2.5 text-[13px] font-bold text-green-700 tabular-nums dark:bg-green-500/[0.16] dark:text-green-400">
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden="true" />
                {Math.round(gain)} {units}
              </span>
            )}
          </div>
          {prediction && (
            <p className="mt-1.5 flex items-center gap-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              <svg viewBox="0 0 16 4" className="h-1 w-4 text-accent" aria-hidden="true">
                <line
                  x1={0}
                  y1={2}
                  x2={16}
                  y2={2}
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              </svg>
              Predicted
              <span className="font-semibold text-zinc-900 tabular-nums dark:text-zinc-50">
                {Math.round(prediction.value).toLocaleString()}
              </span>
              <span className="truncate">· {predictionDetail(prediction, units)}</span>
            </p>
          )}
          <div className="mt-3">
            <OneRepMaxChart
              compact
              points={oneRepMaxPoints}
              predicted={predictedPoints}
              prediction={prediction}
              units={units}
              // Opened over an active workout (onClose set), a tap stays put
              // rather than navigating away mid-session (issue #468).
              onSelectPoint={
                onClose ? undefined : (point) => router.push(`/history/${point.sessionId}`)
              }
            />
          </div>
          <dl className="mt-3 grid grid-cols-3 border-t border-zinc-900/[0.08] pt-3 text-center dark:border-white/[0.08]">
            {[
              {
                label: "Best set",
                value: bestSet ? `${bestSet.weight}×${bestSet.reps}` : "—",
              },
              { label: "Workouts", value: String(workouts?.length ?? 0) },
              {
                label: "Last volume",
                value: lastWorkout ? Math.round(lastWorkout.volume).toLocaleString() : "—",
              },
            ].map((stat, index) => (
              <div
                key={stat.label}
                className={`flex flex-col-reverse ${index > 0 ? "border-l border-zinc-900/[0.08] dark:border-white/[0.08]" : ""}`}
              >
                <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {stat.label}
                </dt>
                <dd className="text-lg font-bold tracking-[-0.02em] tabular-nums">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {isWarmup && (
        <dl className="surface grid grid-cols-3 p-4 text-center">
          {[
            { label: "Last 30 days", value: String(frequency.recentSessionCount) },
            { label: "All time", value: String(frequency.sessionCount) },
            {
              label: "Last done",
              value: frequency.lastDoneAt
                ? frequency.lastDoneAt.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })
                : "—",
            },
          ].map((stat, index) => (
            <div
              key={stat.label}
              className={`flex flex-col-reverse ${index > 0 ? "border-l border-zinc-900/[0.08] dark:border-white/[0.08]" : ""}`}
            >
              <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{stat.label}</dt>
              <dd className="text-lg font-bold tracking-[-0.02em] tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {isCardio && cardioRecords.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className={`${SECTION_LABEL} px-2`}>Records</h2>
          <ul className={SETTINGS_GROUP}>
            {cardioRecords.map((record) => (
              <li key={record.id} className={SETTINGS_ROW}>
                <span className="min-w-0 flex-1 truncate">{record.label}</span>
                <span className="text-xs text-zinc-500 tabular-nums">
                  {record.achievedAt.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "2-digit",
                  })}
                </span>
                <span className="font-semibold tabular-nums">{record.value}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {lastWorkout && (
        <section className="surface p-4" aria-label="Last time">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Last time</h2>
            <span className="text-[13.5px] text-zinc-500 dark:text-zinc-400">
              {shortDate(lastWorkout.date)}
            </span>
          </div>
          <ol className="allow-pwa-select grid grid-cols-3 gap-2">
            {lastWorkout.sets.map((set, index) => (
              <li
                key={set.id}
                className="flex flex-col items-center rounded-control bg-zinc-900/[0.06] px-1 pt-2 pb-2.5 dark:bg-white/[0.08]"
              >
                <span className="text-[11px] font-bold text-zinc-500 dark:text-zinc-400">
                  {lastSetLabels[index]}
                </span>
                <span className="text-base font-semibold tabular-nums">{setLine(set)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {lifted && exercise.trackingType === "weight_reps" && (
        <section className="surface p-4">
          <LiftLeaderboard
            slug={exercise.slug}
            machineBrand={exercise.machineBrand}
            machineModel={exercise.machineModel}
            gym={gym ?? null}
          />
        </section>
      )}
    </>
  );

  const history = (
    <>
      {!isWarmup && resolvedSets && showRest && (
        <RestStatsLine sets={resolvedSets} className="px-2" />
      )}
      {!workouts || workouts.length === 0 ? (
        <p className="px-2 text-sm text-zinc-500 dark:text-zinc-500">No sets logged yet.</p>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className={`${SECTION_LABEL} flex justify-between px-2`}>
            <span>Workouts</span>
            <span className="tabular-nums normal-case tracking-normal">{workouts.length}</span>
          </h2>
          <ul className={SETTINGS_GROUP}>
            {workouts.map((workout) => {
              const ended = workout.sets.some((set) => set.sessionEnded);
              const content = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium tabular-nums">
                      {workoutLine(workout)}
                    </span>
                    <span className="block text-[13px] text-zinc-500 dark:text-zinc-400">
                      {shortDate(workout.date)}
                    </span>
                  </span>
                  {hasPr(workout) && (
                    <span className="flex h-5 items-center gap-0.5 rounded-full bg-amber-500/[0.16] px-1.5 text-[11px] font-extrabold tracking-[0.03em] text-amber-700 dark:text-amber-400">
                      <Trophy className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                      PR
                    </span>
                  )}
                  {lifted && workout.oneRepMax !== null && (
                    <span className="flex flex-col items-end">
                      <span className="font-semibold tabular-nums">
                        {Math.round(workout.oneRepMax).toLocaleString()}
                      </span>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">e1RM</span>
                    </span>
                  )}
                </>
              );
              return (
                <li key={workout.sessionId}>
                  {onClose || !ended ? (
                    <div className={`${SETTINGS_ROW} allow-pwa-select min-h-[62px]`}>{content}</div>
                  ) : (
                    <Link
                      href={`/history/${workout.sessionId}`}
                      data-ripple
                      className={`${SETTINGS_ROW} min-h-[62px]`}
                    >
                      {content}
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-600"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );

  const howTo = (
    <>
      {exercise.imageUrls.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {exercise.imageUrls.map((url) => (
            <img
              key={url}
              src={url}
              alt={exercise.name}
              className="h-40 w-auto rounded-tile object-cover"
            />
          ))}
        </div>
      )}

      {hasMuscles && (
        <section className="surface px-3 py-3.5" aria-label="Muscles worked">
          <BodyMap
            shading={shading}
            view={bodyMapView(shading)}
            label={
              muscleDetail
                ? muscleSummary(
                    targetLabels.primary.map((tag) => tag.label),
                    targetLabels.secondary.map((tag) => tag.label),
                  )
                : muscleSummary(exercise.primaryMuscles, exercise.secondaryMuscles)
            }
            surfaceShading={muscleDetail ? exerciseSurfaceShading(exercise) : undefined}
          />
          {muscleDetail ? (
            <TargetSwatches
              primary={targetLabels.primary}
              secondary={targetLabels.secondary}
              className="mt-2 justify-center"
            />
          ) : (
            <MuscleSwatches
              primary={exercise.primaryMuscles}
              secondary={exercise.secondaryMuscles}
              className="mt-2 justify-center"
            />
          )}
        </section>
      )}

      <ul className={SETTINGS_GROUP}>
        <li>
          <a
            href={demo.url}
            target="_blank"
            rel="noopener noreferrer"
            data-ripple
            className={SETTINGS_ROW}
          >
            <RowTile icon={Play} />
            <span className="min-w-0 flex-1 truncate font-medium">
              {demo.custom ? "Demo video" : "Find a demo video"}
            </span>
            <ExternalLink
              className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-600"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </a>
        </li>
        {!isCardio && (
          <li className={SETTINGS_ROW}>
            <RowTile icon={Star} />
            <span className="min-w-0 flex-1 truncate font-medium">Preference</span>
            <ExercisePreferenceControl userId={userId} slug={exercise.slug} compact />
          </li>
        )}
        {(machine || pulley) && (
          <li className={`${SETTINGS_ROW} allow-pwa-select`}>
            <span className="min-w-0 flex-1 truncate font-medium">Machine</span>
            <span className="truncate text-zinc-500 dark:text-zinc-400">
              {[machine, pulley].filter(Boolean).join(" · ")}
            </span>
          </li>
        )}
        {gym && (
          <li className={SETTINGS_ROW}>
            <RowTile icon={MapPin} />
            <span className="min-w-0 flex-1 truncate font-medium">{gym.name}</span>
          </li>
        )}
      </ul>

      {showsMachineWeights(settings) && resolvedSets && (
        <div className="surface px-4 py-2 empty:hidden">
          <MachineWeights exercise={exercise} settings={settings} sets={resolvedSets} />
        </div>
      )}

      {exercise.instructions.length > 0 && (
        <ol className="surface allow-pwa-select flex flex-col gap-3 p-4 text-[14.5px] leading-snug">
          {exercise.instructions.map((step, index) => (
            <li key={step} className="flex gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-zinc-900/[0.07] text-xs font-bold dark:bg-white/[0.12]"
              >
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );

  return (
    <FloatingCard labelledBy={titleId} onClose={closeToList} grouped>
      {(close) => (
        <>
          <div className="flex touch-none items-start justify-between gap-2 pt-4 pr-3 pl-5">
            <div className="min-w-0 pt-1">
              <h1
                id={titleId}
                aria-label={exerciseDisplayName(exercise)}
                className="text-[26px] leading-tight font-bold tracking-[-0.025em]"
              >
                {heading.title}
              </h1>
              {(details || exercise.isArchived) && (
                <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
                  {exercise.isArchived && (
                    <span className="text-amber-600 dark:text-amber-500">
                      Archived{details ? " · " : ""}
                    </span>
                  )}
                  {details}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {canEdit && (
                <Link
                  href={`/exercises/${exercise.id}/edit`}
                  aria-label="Edit exercise"
                  data-ripple
                  className="press -m-[5px] flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                >
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12] dark:text-zinc-400">
                    <Pencil className="h-[17px] w-[17px]" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                </Link>
              )}
              <CloseButton onClick={close} />
            </div>
          </div>
          <div role="tablist" aria-label="Exercise" className={`mx-4 mt-3.5 ${SEGMENTED_TRACK}`}>
            {TABS.map(({ id: tabId, label }) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={tab === tabId}
                onClick={() => setTab(tabId)}
                className={segmentClass(tab === tabId)}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            key={tab}
            role="tabpanel"
            aria-label={TABS.find((candidate) => candidate.id === tab)?.label}
            className="route-fade flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-3 pb-4 *:shrink-0"
          >
            {tab === "progress" &&
              (hasHistory ? (
                progress
              ) : (
                <p className="px-2 text-sm text-zinc-500 dark:text-zinc-500">No sets logged yet.</p>
              ))}
            {tab === "history" && history}
            {tab === "howto" && howTo}
          </div>
        </>
      )}
    </FloatingCard>
  );
}

function RowTile({ icon: Icon }: { icon: typeof Play }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-control bg-zinc-900/[0.07] dark:bg-white/[0.12]"
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
    </span>
  );
}
