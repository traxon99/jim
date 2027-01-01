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
import { CloseButton } from "@/components/icon-button";
import { ExternalLink, MapPin, Pencil } from "@/components/icons/solar";
import { RestStatsLine, SetRestTag } from "@/components/workout/rest-stats-line";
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
  deletedSessionExerciseIds,
  distanceUnitFor,
  estimatedOneRepMaxSeries,
  exerciseDemo,
  exerciseDisplayName,
  exerciseMuscleShading,
  exerciseSurfaceShading,
  exerciseTargetLabels,
  formatCardioRecordValue,
  formatTimedSet,
  isCardioExercise,
  isWarmupExercise,
  machineName,
  predictOneRepMaxNow,
  predictedOneRepMaxSeries,
  resolveCurrentRows,
  warmupFrequency,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo } from "react";

/**
 * `onClose` opens the card in place (e.g. over an active workout, issue
 * #301) instead of as the /exercises/[id] route: closing calls it rather than
 * navigating back to the Exercises tab, and the Edit link is hidden so a tap
 * can't navigate away mid-workout.
 */
/** Workouts shown under "Your history" (issue #333). */
const HISTORY_WORKOUTS = 5;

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

  // The last few workouts' sets, grouped under one date each (issue #333)
  // rather than a date repeated on every set; sets in the order they were done.
  const history = useMemo(() => {
    if (!resolvedSets) return undefined;
    const groups: { sessionId: string; date: Date; sets: typeof resolvedSets }[] = [];
    for (const set of resolvedSets) {
      const group = groups.find((candidate) => candidate.sessionId === set.sessionId);
      if (group) group.sets.push(set);
      else if (groups.length < HISTORY_WORKOUTS)
        groups.push({ sessionId: set.sessionId, date: set.completedAt, sets: [set] });
    }
    for (const group of groups) {
      group.sets.sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
    }
    return groups;
  }, [resolvedSets]);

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
  const tags = [isWarmup ? "warm-up" : null, isCardio ? "cardio" : null, exercise.equipment].filter(
    (tag): tag is string => Boolean(tag),
  );
  const hasMuscles = exercise.primaryMuscles.length + exercise.secondaryMuscles.length > 0;
  const shading = exerciseMuscleShading(exercise);
  const targetLabels = exerciseTargetLabels(exercise);
  // Rows synced before the column existed have no videoUrl at all.
  const demo = exerciseDemo({ name: exercise.name, videoUrl: exercise.videoUrl ?? null });
  const machine = machineName(exercise);
  const pulley = exercise.pulleyType ? PULLEY_LABELS[exercise.pulleyType] : null;

  return (
    <FloatingCard labelledBy={titleId} onClose={closeToList}>
      {(close) => (
        <>
          <div className="flex touch-none items-start justify-between gap-2 px-4 pt-4">
            <div>
              <h1 id={titleId} className="text-xl font-semibold">
                {exerciseDisplayName(exercise)}
              </h1>
              {exercise.isArchived && (
                <p className="text-xs text-amber-600 dark:text-amber-500">Archived</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && (
                <Link
                  href={`/exercises/${exercise.id}/edit`}
                  aria-label="Edit exercise"
                  className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-zinc-500 dark:text-zinc-500"
                >
                  <Pencil className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                </Link>
              )}
              <CloseButton onClick={close} />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-3 pb-4">
            {!isCardio && <ExercisePreferenceControl userId={userId} slug={exercise.slug} />}

            {showsMachineWeights(settings) && resolvedSets && (
              <MachineWeights exercise={exercise} settings={settings} sets={resolvedSets} />
            )}

            {exercise.imageUrls.length > 0 && (
              <div className="flex gap-2 overflow-x-auto">
                {exercise.imageUrls.map((url) => (
                  <img
                    key={url}
                    src={url}
                    alt={exercise.name}
                    className="h-40 w-auto rounded-lg object-cover"
                  />
                ))}
              </div>
            )}

            {hasMuscles && (
              <section>
                <h2 className="text-sm font-semibold">Muscles worked</h2>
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
                  className="mt-2"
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

            <a
              href={demo.url}
              target="_blank"
              rel="noopener noreferrer"
              data-ripple
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-300 px-4 text-sm font-medium dark:border-zinc-700"
            >
              <ExternalLink className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              {demo.custom ? "Watch demo video" : "Find a demo video"}
            </a>

            {(machine || pulley || gym) && (
              <section className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">Machine</h2>
                {(machine || pulley) && (
                  <p className="allow-pwa-select text-sm text-zinc-700 dark:text-zinc-300">
                    {[machine, pulley].filter(Boolean).join(" · ")}
                  </p>
                )}
                {gym && (
                  <p className="flex min-w-0 items-center gap-1 text-sm text-zinc-600 dark:text-zinc-400">
                    <MapPin className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">At {gym.name}</span>
                  </p>
                )}
              </section>
            )}

            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-zinc-100 px-2 py-1 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {exercise.instructions.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold">Instructions</h2>
                <ol className="allow-pwa-select mt-1 list-decimal space-y-1 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
                  {exercise.instructions.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </section>
            )}

            {isWarmup && (
              <section>
                <h2 className="text-sm font-semibold">How often</h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-500">
                  Warm-ups are tracked by how often you do them, not for PRs.
                </p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
                  {[
                    { label: "Last 30 days", value: String(frequency.recentSessionCount) },
                    { label: "All time", value: String(frequency.sessionCount) },
                    {
                      label: "Last done",
                      value: frequency.lastDoneAt ? frequency.lastDoneAt.toLocaleDateString() : "—",
                    },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-lg bg-zinc-100 px-2 py-2 dark:bg-zinc-900"
                    >
                      <dt className="text-xs text-zinc-500 dark:text-zinc-500">{stat.label}</dt>
                      <dd className="text-base font-semibold tabular-nums">{stat.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {isCardio && cardioRecords.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold">Records</h2>
                <ul className="mt-2 divide-y divide-zinc-900/10 rounded-2xl bg-zinc-100 dark:divide-white/10 dark:bg-zinc-900">
                  {cardioRecords.map((record) => (
                    <li key={record.id} className="flex min-h-11 items-center gap-3 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm">{record.label}</span>
                      <span className="text-xs text-zinc-500 tabular-nums">
                        {record.achievedAt.toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          year: "2-digit",
                        })}
                      </span>
                      <span className="text-base font-semibold tabular-nums">{record.value}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {!isWarmup && !isCardio && oneRepMaxPoints.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold">Estimated and predicted 1RM</h2>
                <div className="mt-2">
                  <OneRepMaxChart
                    points={oneRepMaxPoints}
                    predicted={predictedPoints}
                    prediction={prediction}
                    units={settings.units}
                    // Opened over an active workout (onClose set), a tap stays put
                    // rather than navigating away mid-session (issue #468).
                    onSelectPoint={
                      onClose ? undefined : (point) => router.push(`/history/${point.sessionId}`)
                    }
                  />
                </div>
              </section>
            )}

            {!isWarmup && !isCardio && exercise.trackingType === "weight_reps" && (
              <LiftLeaderboard
                slug={exercise.slug}
                machineBrand={exercise.machineBrand}
                machineModel={exercise.machineModel}
                gym={gym ?? null}
              />
            )}

            <section>
              <h2 className="text-sm font-semibold">Your history</h2>
              {!isWarmup && resolvedSets && showRest && (
                <RestStatsLine sets={resolvedSets} className="mt-1" />
              )}
              {!history || history.length === 0 ? (
                <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-500">No sets logged yet.</p>
              ) : (
                <div className="allow-pwa-select mt-1 flex flex-col gap-3 text-sm">
                  {history.map((group) => (
                    <section key={group.sessionId} className="flex flex-col">
                      <h3 className="text-xs font-medium text-zinc-500 dark:text-zinc-500">
                        {group.date.toLocaleDateString(undefined, {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        })}
                      </h3>
                      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
                        {group.sets.map((set) => (
                          <li key={set.id} className="flex justify-between gap-2 py-2">
                            <span className="flex items-center gap-2">
                              <span className="tabular-nums">
                                {set.weight != null && set.reps != null
                                  ? // Numeric columns come back as "195.00" (issue #333).
                                    `${Number(set.weight)} × ${set.reps}`
                                  : set.reps != null
                                    ? `${set.reps} reps`
                                    : (formatTimedSet(set, distanceUnit) ?? "—")}
                              </span>
                              {showRest && <SetRestTag set={set} />}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </FloatingCard>
  );
}
