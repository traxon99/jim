"use client";

import { CardioSportTile } from "@/components/cardio/cardio-sport";
import { CardioHero, CardioRecordStrip, CardioSplits } from "@/components/cardio/cardio-summary";
import { WorkoutHeartRate } from "@/components/garmin/workout-heart-rate";
import { CardioDetailCard } from "@/components/history/cardio-detail-card";
import {
  HERO_ACTION,
  LiftTableCard,
  RecordsStrip,
  SessionHero,
} from "@/components/history/session-highlights";
import { WorkoutEditor } from "@/components/history/workout-editor";
import { BookmarkPlus, Gallery, Pencil, Share } from "@/components/icons/solar";
import { LoadingText } from "@/components/loading-text";
import { FLOATING_BUTTON, PAGE_BODY, PageHeader, SECTION_LABEL } from "@/components/page-header";
import { SETTINGS_GROUP } from "@/components/profile/settings-rows";
import { RoutineGlowById, RoutineIconTileById } from "@/components/routines/routine-icon-by-id";
import { ShareImageButton } from "@/components/share-card/share-image-button";
import { UndoBar, useUndoable } from "@/components/undo-bar";
import { keepOneOff } from "@/components/workout/one-off-cards";
import { SessionPartnerSets } from "@/components/workout/partner-mode";
import { RestStatsLine, WorkStatsLine } from "@/components/workout/rest-stats-line";
import { ShareWorkoutButton } from "@/components/workout/share-workout-button";
import { StravaPostRow } from "@/components/workout/strava-post-row";
import { type SessionExerciseRow, db } from "@/lib/db/schema";
import { discardIfEmpty } from "@/lib/garmin/add-lifts";
import { buildMuscleVolumeSets } from "@/lib/history/muscle-volume-data";
import {
  buildSessionDetailExercises,
  cardioOnlySummary,
  countWindowPrs,
  summaryInputSets,
} from "@/lib/history/session-detail-entries";
import { useWindowPrs } from "@/lib/history/window-prs";
import {
  type SaveWorkoutEditResult,
  WorkoutEditError,
  saveWorkoutEdit,
} from "@/lib/sessions/edit-workout";
import { deleteSession } from "@/lib/sessions/finalize-session";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { showsRestStats, showsRpe, showsSetTimer, showsTempo } from "@/lib/settings/features";
import { type CardExtras, workoutCardInput } from "@/lib/share-card/build";
import { useStravaActivities, useStravaConnection } from "@/lib/strava/use-strava";
import { buildWorkoutShareText } from "@/lib/workout/share-text";
import { useSessionCardioRecords } from "@/lib/workout/use-session-cardio-records";
import {
  deriveUntitledSessionName,
  distanceUnitFor,
  resolveCurrentRows,
  stravaActivityUrl,
  summarizeSession,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

/** One stable array, so a live query keyed on it doesn't restart every render. */
const NO_ITEMS: SessionExerciseRow[] = [];

export function SessionDetail({ id, userId }: { id: string; userId: string }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  // Edit mode (issue #882): the editor replaces the page until Save or X.
  // "Add lifts" on a Garmin activity (issue #966) opens a new workout straight into it.
  const adding = useSearchParams().get("edit") === "1";
  const [editing, setEditing] = useState(adding);
  const [undoError, setUndoError] = useState<string | null>(null);
  const undoEdit = useUndoable<SaveWorkoutEditResult>();
  // A posted workout can't be deleted from Strava by Jim, so deleting it asks first (issue #836).
  const [askingAboutStrava, setAskingAboutStrava] = useState(false);
  const stravaConnection = useStravaConnection().load;
  const { activities: stravaActivities } = useStravaActivities(
    [id],
    stravaConnection.status === "ready" && stravaConnection.connected,
  );
  // Leaving "Add lifts" any way but Save takes the empty workout back.
  useEffect(() => {
    if (!adding) return;
    return () => {
      // Still on this page: React re-running the effect, not the user leaving.
      if (window.location.pathname !== `/history/${id}`) void discardIfEmpty(id);
    };
  }, [adding, id]);
  const stravaActivityId =
    stravaActivities?.[id]?.status === "posted" ? (stravaActivities[id]?.activityId ?? null) : null;
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const session = useLiveQuery(async () => (await db.sessions.get(id)) ?? null, [id]);
  // The one-off this workout came from, while it's still around to keep (#798).
  const oneOff = useLiveQuery(async () => {
    const routineId = session?.routineId;
    const routine = routineId ? await db.routines.get(routineId) : undefined;
    return routine?.oneOff && !routine.deletedAt ? routine : null;
  }, [session?.routineId]);
  const rawSessionExercises = useLiveQuery(
    () => db.sessionExercises.where("sessionId").equals(id).toArray(),
    [id],
  );
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const rawSets = useLiveQuery(async () => {
    const sessionExerciseIds = (
      await db.sessionExercises.where("sessionId").equals(id).toArray()
    ).map((se) => se.id);
    if (sessionExerciseIds.length === 0) return [];
    return db.sets.where("sessionExerciseId").anyOf(sessionExerciseIds).toArray();
  }, [id]);
  const rawPersonalRecords = useLiveQuery(() => db.personalRecords.toArray(), []);
  const windowPrs = useWindowPrs(
    (rawSessionExercises ?? []).filter((se) => !se.deletedAt).map((se) => se.exerciseId),
  );

  const groups = useMemo(
    () =>
      // Exercises queued but never logged (skipped warm-ups) aren't part of the workout (#1029).
      buildSessionDetailExercises(
        id,
        rawSessionExercises ?? [],
        exercises ?? [],
        rawSets ?? [],
        rawPersonalRecords ?? [],
        windowPrs,
      ).filter((group) => group.sets.length > 0),
    [id, rawSessionExercises, exercises, rawSets, rawPersonalRecords, windowPrs],
  );

  const summary = useMemo(() => {
    if (!session) return null;
    // A count of achieved PR rows, not distinct sets — mirrors
    // SessionSummary's prCount (S6): one set can beat several PR kinds at once.
    // 30/60/90 day PRs count too (issue #1038).
    const prCount =
      groups.reduce(
        (count, group) =>
          count + group.sets.reduce((setCount, set) => setCount + set.prKinds.length, 0),
        0,
      ) + countWindowPrs(groups);
    return summarizeSession(
      summaryInputSets(groups),
      session.startedAt,
      session.endedAt ?? new Date(),
      prCount,
    );
  }, [session, groups]);

  // Cardio (issue #1040): a workout with nothing else leads with its distance.
  const distanceUnit = distanceUnitFor(settings.units);
  const cardio = useMemo(() => cardioOnlySummary(groups, distanceUnit), [groups, distanceUnit]);
  const cardioRecords = useSessionCardioRecords(
    rawSessionExercises ?? NO_ITEMS,
    exercises,
    distanceUnit,
  );

  const displayName = useMemo(() => {
    if (!session) return null;
    if (session.name) return session.name;
    const muscleVolumeSets = buildMuscleVolumeSets(
      [session],
      rawSessionExercises ?? [],
      exercises ?? [],
      rawSets ?? [],
    );
    return deriveUntitledSessionName(session.startedAt, muscleVolumeSets);
  }, [session, rawSessionExercises, exercises, rawSets]);

  const shareText = useMemo(
    () =>
      session && summary
        ? buildWorkoutShareText({
            name: displayName,
            startedAt: session.startedAt,
            units: settings.units,
            summary,
            exercises: groups,
          })
        : null,
    [session, summary, displayName, settings.units, groups],
  );

  const buildWorkoutCard = useCallback(
    (extras: CardExtras) => ({
      kind: "workout" as const,
      input: workoutCardInput(
        {
          name: displayName,
          startedAt: session?.startedAt ?? new Date(0),
          endedAt: session?.endedAt ?? null,
          units: settings.units,
          groups,
        },
        extras,
      ),
    }),
    [displayName, session?.startedAt, session?.endedAt, settings.units, groups],
  );

  if (session === undefined) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }

  if (session === null || session.deletedAt) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h1 className="text-xl font-semibold">Workout not found</h1>
        <Link href="/history" className="text-sm font-medium underline underline-offset-4">
          Back to history
        </Link>
      </main>
    );
  }

  async function handleUndoEdit() {
    const result = undoEdit.take();
    if (!result) return;
    setUndoError(null);
    try {
      await saveWorkoutEdit(id, result.undo, result.undoPain);
    } catch (caught) {
      // Shown by the bar, which comes back so Undo can be tried again (#517).
      setUndoError(caught instanceof WorkoutEditError ? caught.message : "Couldn't undo the edit.");
      undoEdit.offer("Workout saved", result);
    }
  }

  if (editing) {
    return (
      <WorkoutEditor
        sessionId={id}
        userId={userId}
        onCancel={() => {
          if (adding) router.replace("/history");
          else setEditing(false);
        }}
        onSaved={(result) => {
          setEditing(false);
          if (adding) router.replace(`/history/${id}`);
          setUndoError(null);
          if (result.changed) undoEdit.offer("Workout saved", result);
        }}
      />
    );
  }

  async function handleDelete() {
    if (!session) return;
    if (stravaActivityId && !askingAboutStrava) {
      setAskingAboutStrava(true);
      return;
    }
    if (!stravaActivityId && !confirm("Delete this workout? This can't be undone.")) return;
    setDeleting(true);
    try {
      await deleteSession(session);
      router.push("/history");
    } finally {
      setDeleting(false);
    }
  }

  const lifts = groups.filter((group) => !group.cardioKind);
  const when = (
    <span className="truncate">
      {/* "Mon, Sep 28 · 5:30 PM" rather than toLocaleString's seconds (issue #333). */}
      {session.startedAt.toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      })}{" "}
      ·{" "}
      {session.startedAt.toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })}
    </span>
  );
  const heroActions = (oneOff || (session.endedAt && shareText)) && (
    <>
      {oneOff && (
        // Keep the one-off this workout came from (issue #798).
        <button type="button" onClick={() => void keepOneOff(oneOff)} className={HERO_ACTION}>
          <BookmarkPlus className="h-[18px] w-[18px]" aria-hidden="true" />
          Save as routine
        </button>
      )}
      {session.endedAt && shareText && (
        <>
          <ShareWorkoutButton
            title={displayName ?? "Workout"}
            text={shareText}
            icon={<Share className="h-[18px] w-[18px]" aria-hidden="true" />}
            className={HERO_ACTION}
          />
          <ShareImageButton
            build={buildWorkoutCard}
            title={displayName ?? "Workout"}
            text={shareText}
            routineId={session.routineId}
            on={session.startedAt}
            label="Share image"
            className={HERO_ACTION}
          >
            <Gallery className="h-[18px] w-[18px]" aria-hidden="true" />
            Image
          </ShareImageButton>
        </>
      )}
    </>
  );

  return (
    <main className="route-fade flex flex-1 flex-col">
      <PageHeader
        title={displayName ?? "Workout"}
        back={{ href: "/history", label: "History" }}
        actions={
          session.endedAt ? (
            <button
              type="button"
              onClick={() => {
                undoEdit.take();
                setEditing(true);
              }}
              aria-label="Edit workout"
              className={FLOATING_BUTTON}
            >
              <Pencil className="h-[22px] w-[22px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : undefined
        }
      />
      <div className={PAGE_BODY}>
        {undoEdit.label && (
          <UndoBar
            label={undoEdit.label}
            undoLabel="Undo edit"
            onUndo={() => void handleUndoEdit()}
          />
        )}
        {undoError && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {undoError}
          </p>
        )}
        {cardio ? (
          <CardioHero
            summary={cardio}
            meta={
              <>
                {session.routineId ? (
                  <RoutineIconTileById routineId={session.routineId} size="sm" />
                ) : (
                  <CardioSportTile kind={cardio.kind} />
                )}
                {when}
              </>
            }
            actions={heroActions}
          />
        ) : (
          <SessionHero
            glow={<RoutineGlowById routineId={session.routineId} />}
            meta={
              <>
                <RoutineIconTileById routineId={session.routineId} size="sm" />
                {when}
              </>
            }
            volume={summary?.totalVolume ?? 0}
            units={settings.units}
            minutes={summary ? Math.round(summary.durationSeconds / 60) : 0}
            sets={summary?.setCount ?? 0}
            prs={summary?.prCount ?? 0}
            actions={heroActions}
          />
        )}

        {(showsRestStats(settings) || showsSetTimer(settings)) && (
          <div className="-mt-2 flex flex-col gap-0.5 px-1">
            {showsRestStats(settings) && (
              <RestStatsLine sets={groups.flatMap((group) => group.sets)} />
            )}
            {showsSetTimer(settings) && (
              <WorkStatsLine sets={groups.flatMap((group) => group.sets)} />
            )}
          </div>
        )}

        {session.notes && (
          <p className="allow-pwa-select surface p-4 text-[15px] text-zinc-700 dark:text-zinc-300">
            {session.notes}
          </p>
        )}

        <CardioRecordStrip records={cardioRecords ?? []} />
        <RecordsStrip groups={groups} units={settings.units} backHref={`/history/${id}`} />

        {session.endedAt && (
          <WorkoutHeartRate
            session={session}
            title={displayName ?? "workout"}
            groups={groups}
            rawSets={rawSets ?? []}
            userId={userId}
          />
        )}

        <CardioSplits groups={groups} unit={distanceUnit} />

        {lifts.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className={`flex justify-between px-1 ${SECTION_LABEL}`}>
              Lifts
              <span className="font-medium normal-case tracking-normal tabular-nums">
                {lifts.length}
              </span>
            </h2>
            {lifts.map((group) => (
              <LiftTableCard
                key={group.sessionExerciseId}
                group={group}
                units={settings.units}
                backHref={`/history/${id}`}
                showRpe={showsRpe(settings)}
                showRest={showsRestStats(settings)}
                showWork={showsSetTimer(settings)}
                showTempo={showsTempo(settings)}
              />
            ))}
          </section>
        )}

        {lifts.length < groups.length && (
          <section className="flex flex-col gap-3">
            <h2 className={`px-1 ${SECTION_LABEL}`}>Cardio</h2>
            {groups.map(
              (group) =>
                group.cardioKind && (
                  <CardioDetailCard
                    key={group.sessionExerciseId}
                    group={group}
                    kind={group.cardioKind}
                    unit={distanceUnit}
                    backHref={`/history/${id}`}
                  />
                ),
            )}
          </section>
        )}

        <SessionPartnerSets session={session} />

        {session.endedAt && <StravaPostRow session={session} mode="history" />}
        {askingAboutStrava && stravaActivityId && (
          <div role="alert" className="surface flex flex-col gap-2 p-4 text-sm">
            <p>
              This workout is on Strava. Deleting it here leaves it there; remove it on Strava too.
            </p>
            <a
              href={stravaActivityUrl(stravaActivityId)}
              target="_blank"
              rel="noopener noreferrer"
              data-ripple
              className={HERO_ACTION}
            >
              Open on Strava
            </a>
            <button
              type="button"
              onClick={() => setAskingAboutStrava(false)}
              className="min-h-11 rounded-control px-4 py-2 font-medium"
            >
              Cancel
            </button>
          </div>
        )}
        <div className={SETTINGS_GROUP}>
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting}
            className="min-h-12 w-full px-4 py-3 text-base font-semibold text-red-600 disabled:opacity-50 dark:text-red-400"
          >
            {deleting ? "Deleting…" : askingAboutStrava ? "Delete anyway" : "Delete workout"}
          </button>
        </div>
      </div>
    </main>
  );
}
