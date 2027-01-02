"use client";

import { LiveCardioPill } from "@/components/cardio/live-cardio-pill";
import { LiveCardioScreen } from "@/components/cardio/live-cardio-screen";
import {
  CoopBarMarks,
  CoopCrewSheet,
  CoopEventToast,
  CoopLiftLines,
  CoopProgressBar,
  coopFriends,
} from "@/components/coop/coop-workout";
import { prpRotationActions } from "@/components/dpr/rotation-actions";
import { ExercisePicker } from "@/components/exercise-picker";
import { Bandage, Focus, UsersRound } from "@/components/icons/solar";
import type { ExerciseInjury } from "@/components/injuries/injury-hint";
import { PainCheckin } from "@/components/injuries/pain-checkin";
import { ReportInjuryCard } from "@/components/injuries/report-injury-card";
import { LoadingText } from "@/components/loading-text";
import { RoutineIconById, RoutineIconTileById } from "@/components/routines/routine-icon-by-id";
import { SHELL_SCROLLER_ATTRIBUTE } from "@/components/shell-scroller";
import {
  preferencesAction,
  removeExerciseAction,
  reorderExercisesAction,
  replaceExerciseAction,
  supersetActions,
  supersetMemberIds,
} from "@/components/supersets/superset-actions";
import { SupersetPickerCard } from "@/components/supersets/superset-picker-card";
import { CardioExerciseSection } from "@/components/workout/cardio-exercise-section";
import { primeRestAlertAudio } from "@/lib/audio/rest-alert";
import { logLiveCardio } from "@/lib/cardio/finish-cardio";
import {
  clearLiveCardio,
  getLiveCardio,
  setLiveCardio,
  updateLiveCardio,
  useLiveCardioMode,
} from "@/lib/cardio/live-store";
import { coopBelongsTo, useActiveCoop } from "@/lib/coop/active";
import { buildCoopState } from "@/lib/coop/state";
import { useCoopLive } from "@/lib/coop/use-coop-live";
import { mutate } from "@/lib/db/mutate";
import {
  type ExerciseRow,
  type RoutineExerciseRow,
  type SessionExerciseRow,
  type SetRow,
  db,
} from "@/lib/db/schema";
import { dprCallFor, dprVolumeSets } from "@/lib/dpr/calls";
import { useDprContext } from "@/lib/dpr/use-dpr-calls";
import { useInjuries, useTodayKey } from "@/lib/injuries/use-injuries";
import {
  type PartnerSetOnLift,
  loadPartnerHistory,
  logPartnerSet,
  partnerLastTimes,
  partnerSetsBySection,
  recentPartnerNames,
  setSessionPartner,
  unlogPartnerSet,
} from "@/lib/partner";
import { ruleCallFor, ruleOf } from "@/lib/progression/calls";
import { useRuleSnapshot } from "@/lib/progression/use-rule-snapshot";
import { cancelSession, finalizeSession } from "@/lib/sessions/finalize-session";
import { exercisesWithoutHistory } from "@/lib/sessions/previous-set-lookup";
import { suggestExercisesFromDb } from "@/lib/sessions/smart-workout";
import { useRestTimer } from "@/lib/sessions/use-rest-timer";
import { useSetTimer } from "@/lib/sessions/use-set-timer";
import {
  DEFAULT_SETTINGS,
  defaultSetCount,
  showsInjuryHints,
  showsPaceTracker,
  showsPartnerMode,
  showsSetTimer,
  showsTempoCues,
} from "@/lib/settings";
import {
  addExerciseItems,
  applySupersetChanges as applyItemSupersetChanges,
  formSupersetIn,
  reorderItemsIn,
} from "@/lib/supersets/item-mutations";
import { getDeviceId } from "@/lib/sync/engine";
import { useWakeLock } from "@/lib/wake-lock";
import { unlockTempoCueAudio } from "@/lib/workout/tempo-cue-player";
import { useTempoCues } from "@/lib/workout/use-tempo-cues";
import {
  type PaceExercise,
  SET_READY_SECONDS,
  type StarterSets,
  type SupersetChange,
  type Tempo,
  coopLiftKey,
  exerciseDisplayName,
  exerciseInjuryGuidance,
  formSuperset,
  injuryAreaLabel,
  isCardioExercise,
  isFocusExerciseComplete,
  isInjuryOpenOn,
  isLastRemainingSet,
  isWarmupComplete,
  isWarmupExercise,
  isWorkoutComplete,
  nextSupersetGroup,
  normalizeSupersets,
  parseInjuryRules,
  parseTempo,
  partitionWarmups,
  plateauWorkoutLift,
  resolveCurrentRows,
  resolveFocusedExerciseIndex,
  resolveNextSetExerciseIndex,
  starterSets,
  stopLive,
  supersetBlocks,
  supersetFollowUp,
  supersetLabels,
  todaysPain,
  uuidv7,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DoneExerciseRow } from "./done-exercise-row";
import { FocusView, type FocusViewExercise } from "./focus-view";
import { PaceTracker } from "./pace-tracker";
import { type Lifter, LifterSwitch, PartnerExerciseCard, PartnerPickerCard } from "./partner-mode";
import { ReorderExercisesSheet } from "./reorder-exercises-sheet";
import { RestTimerBar } from "./rest-timer-bar";
import { SessionExerciseSection } from "./session-exercise-section";
import { lastTimeLine } from "./session-set-ui";
import { SessionSummary } from "./session-summary";
import { SetTimerBar } from "./set-timer-bar";
import type { LongPressStart } from "./use-long-press";
import { usePaceCalibration } from "./use-pace-calibration";
import { WarmupBlock } from "./warmup-block";
import { WarmupExerciseSection } from "./warmup-exercise-section";

/** How long after the last keystroke session notes save (issue #987). */
const NOTES_SAVE_DELAY_MS = 600;

/**
 * How many sets an exercise plans: the routine's target plus any warm-up
 * sets added from its ⋯ menu (issue #271). Null when there's neither, and
 * with warm-ups but no target, at least one working set after them.
 */
function plannedSetCountFor(
  item: SessionExerciseRow,
  target: Pick<RoutineExerciseRow, "targetSets"> | undefined,
): number | null {
  const targetSets = target?.targetSets ?? null;
  const warmupSets = item.warmupSets ?? 0;
  if (targetSets == null) return warmupSets > 0 ? warmupSets + 1 : null;
  return targetSets + warmupSets;
}

export function ActiveSession({ id, userId }: { id: string; userId: string }) {
  const router = useRouter();
  const [pickerOpen, setPickerOpen] = useState(false);
  // Issue #226: an ad hoc workout's Add exercise menu suggests a few lifts.
  const [suggestedExerciseIds, setSuggestedExerciseIds] = useState<string[]>([]);
  // The exercise whose ⋯ Replace Exercise opened the picker (issue #271).
  const [replacingId, setReplacingId] = useState<string | null>(null);
  // The exercise whose Create/Edit Superset card is open (issue #360).
  const [supersetFromId, setSupersetFromId] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  // Finished exercises fold to one line (#854); these are the ones reopened.
  const [openedDoneIds, setOpenedDoneIds] = useState<ReadonlySet<string>>(new Set());
  const [focusedIndex, setFocusedIndex] = useState(0);
  // The condensed list for rearranging (issue #658): which exercise opened
  // it, and the finger still holding it when a long press did.
  const [reordering, setReordering] = useState<{
    itemId: string;
    start: LongPressStart | null;
  } | null>(null);

  const session = useLiveQuery(async () => (await db.sessions.get(id)) ?? null, [id]);
  const rawSessionExercises = useLiveQuery(
    () => db.sessionExercises.where("sessionId").equals(id).toArray(),
    [id],
  );
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const routine = useLiveQuery(
    async () => (session?.routineId ? await db.routines.get(session.routineId) : undefined),
    [session?.routineId],
  );
  const warmupRoutineId = routine?.warmupRoutineId ?? null;
  const warmupRoutine = useLiveQuery(
    async () => (warmupRoutineId ? await db.routines.get(warmupRoutineId) : undefined),
    [warmupRoutineId],
  );
  // The linked warm-up routine's items come first so the session routine's
  // own entry for the same exercise (if any) wins as the target below.
  const rawRoutineExercises = useLiveQuery(async () => {
    const routineIds = [warmupRoutineId, session?.routineId].filter(
      (routineId): routineId is string => Boolean(routineId),
    );
    if (routineIds.length === 0) return [] as RoutineExerciseRow[];
    const rows = await db.routineExercises.where("routineId").anyOf(routineIds).toArray();
    return rows.sort((a, b) => routineIds.indexOf(a.routineId) - routineIds.indexOf(b.routineId));
  }, [session?.routineId, warmupRoutineId]);
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const dprContext = useDprContext();
  // Open injuries (issue #627): affected exercises get the icon and today's
  // suggestion, and a workout without today's check-in asks for one.
  const injuryData = useInjuries();
  const today = useTodayKey();
  const [reportingInjury, setReportingInjury] = useState(false);
  // Partner mode (issue #891): whose sets the list shows, and the picker.
  const [lifter, setLifter] = useState<Lifter>("me");
  const [partnerPickerOpen, setPartnerPickerOpen] = useState(false);
  // The lift whose set was just logged: after the switch flips, the other
  // side opens on that same lift, not at the old side's scroll (#677).
  const [turnLiftId, setTurnLiftId] = useState<string | null>(null);
  const firstLifterRender = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the side changes, reading the lift at that moment.
  useLayoutEffect(() => {
    if (firstLifterRender.current) {
      firstLifterRender.current = false;
      return;
    }
    // Scrolls only the shell scroller, by hand: scrollIntoView can also move
    // the page itself, which the keyboard guard forbids here (#858).
    const scroller = document.querySelector<HTMLElement>(`[${SHELL_SCROLLER_ATTRIBUTE}]`);
    if (!scroller) return;
    const lift = turnLiftId
      ? scroller.querySelector<HTMLElement>(`[data-turn-lift="${turnLiftId}"]`)
      : null;
    if (!lift) {
      scroller.scrollTo({ top: 0 });
      return;
    }
    const box = scroller.getBoundingClientRect();
    const target = lift.getBoundingClientRect();
    const centered = target.top - box.top + scroller.scrollTop - (box.height - target.height) / 2;
    scroller.scrollTo({ top: Math.max(0, centered) });
  }, [lifter]);
  const openInjuries = useMemo(
    () => (injuryData?.injuries ?? []).filter((injury) => isInjuryOpenOn(injury, today)),
    [injuryData, today],
  );
  const uncheckedInjuries = useMemo(
    () =>
      openInjuries.filter(
        (injury) => todaysPain(injuryData?.checkins ?? [], injury.id, today) === null,
      ),
    [openInjuries, injuryData, today],
  );

  const restTimer = useRestTimer(id);
  const setTimer = useSetTimer(id);
  const setTimerOn = showsSetTimer(settings);
  // Tempo cues (issue #846): the set timer enables them. The tempo the Start
  // set tap armed plays until the set ends; muting is per exercise, this
  // workout only, and isn't saved.
  const tempoCuesOn = showsTempoCues(settings);
  const cueStyle = settings.tempoCueStyle ?? "voice";
  const countReps = settings.tempoCountReps === true;
  const [cueArm, setCueArm] = useState<{ sessionExerciseId: string; tempo: Tempo } | null>(null);
  // Where the next Start set's cues point outside focus mode: the lift just
  // given a tempo, or the one the last logged set leads to.
  const [nextSetHintId, setNextSetHintId] = useState<string | null>(null);
  const [mutedCueIds, setMutedCueIds] = useState<ReadonlySet<string>>(() => new Set());
  // Each lift's next-set reps box (issue #867): the cues run for that many
  // reps, and follow it if it's changed while the set runs.
  const [cueRepsById, setCueRepsById] = useState<ReadonlyMap<string, number | null>>(
    () => new Map(),
  );
  const reportCueReps = useCallback((sessionExerciseId: string, reps: number | null) => {
    setCueRepsById((current) =>
      current.get(sessionExerciseId) === reps
        ? current
        : new Map(current).set(sessionExerciseId, reps),
    );
  }, []);
  const cueReps = cueArm ? (cueRepsById.get(cueArm.sessionExerciseId) ?? null) : null;
  const disarmCues = useCallback(() => setCueArm(null), []);
  useTempoCues({
    timer: setTimer,
    tempo: tempoCuesOn ? (cueArm?.tempo ?? null) : null,
    reps: cueReps,
    style: cueStyle,
    countReps,
    onDisarm: disarmCues,
  });
  const isActive = session != null && !session.endedAt && !session.deletedAt;
  // Cardio being timed (issue #1040): full screen, or one of the rows.
  const liveMode = useLiveCardioMode(id);
  const pathname = usePathname();
  useWakeLock(isActive);

  const exerciseById = useMemo(() => {
    const map = new Map<string, ExerciseRow>();
    for (const exercise of exercises ?? []) map.set(exercise.id, exercise);
    return map;
  }, [exercises]);

  // Warm-ups (issue #59) always display as one block at the top, even one
  // added mid-workout — so the display order is warm-ups, then the rest.
  const { warmupItems, mainItems } = useMemo(() => {
    const live = (rawSessionExercises ?? [])
      .filter((se) => !se.deletedAt)
      .sort((a, b) => a.position - b.position);
    const { warmups, main } = partitionWarmups(live, (exerciseId) => {
      const exercise = exerciseById.get(exerciseId);
      return exercise != null && isWarmupExercise(exercise);
    });
    return { warmupItems: warmups, mainItems: main };
  }, [rawSessionExercises, exerciseById]);
  const sessionExercises = useMemo(() => [...warmupItems, ...mainItems], [warmupItems, mainItems]);
  // Supersets (issue #228) are among the main exercises only — warm-ups
  // always sit in their own block.
  // Each superset's letter, keyed by its first exercise — where its heading goes.
  const supersetLetterByFirstId = useMemo(() => {
    const map = new Map<string, string>();
    for (const block of supersetBlocks(mainItems)) {
      const first = block.items[0];
      if (block.letter && first) map.set(first.id, block.letter);
    }
    return map;
  }, [mainItems]);
  const supersetLabelById = useMemo(() => supersetLabels(mainItems), [mainItems]);
  const warmupTargetMinutes = routine?.warmupMinutes ?? warmupRoutine?.warmupMinutes ?? null;

  const plateauConfig = dprContext?.plateau;
  const plateauToday = dprContext?.today;
  const plateau = useMemo(
    () => (plateauConfig && plateauToday ? { config: plateauConfig, today: plateauToday } : null),
    [plateauConfig, plateauToday],
  );
  const targetByExerciseId = useMemo(() => {
    const map = new Map<string, RoutineExerciseRow>();
    for (const item of rawRoutineExercises ?? []) {
      if (!item.deletedAt) map.set(item.exerciseId, item);
    }
    // A variant rung's exercise (issue #914) takes its lift's sets and reps.
    if (plateau) {
      for (const item of [...map.values()]) {
        const { exerciseId } = plateauWorkoutLift(plateau.config, item.exerciseId, plateau.today);
        if (exerciseId !== item.exerciseId && !map.has(exerciseId)) {
          map.set(exerciseId, { ...item, exerciseId, targetWeight: null });
        }
      }
    }
    return map;
  }, [rawRoutineExercises, plateau]);
  const hasRules = useMemo(
    () => [...targetByExerciseId.values()].some((item) => ruleOf(item) !== null),
    [targetByExerciseId],
  );
  const ruleSnapshot = useRuleSnapshot(hasRules, dprContext?.snapshot ?? null);

  const sessionExerciseIds = useMemo(() => sessionExercises.map((se) => se.id), [sessionExercises]);
  const idsKey = sessionExerciseIds.join(",");
  const rawSets = useLiveQuery(
    () =>
      sessionExerciseIds.length > 0
        ? db.sets.where("sessionExerciseId").anyOf(sessionExerciseIds).toArray()
        : Promise.resolve<SetRow[]>([]),
    [idsKey],
  );

  const partnerOn = showsPartnerMode(settings);
  const partnerName = partnerOn ? (session?.partnerName ?? null) : null;
  // Every partner set on this phone: this workout's, plus each partner's
  // last time on a lift and the picker's recent names. Only read with
  // partner mode on.
  const allPartnerSets = useLiveQuery(
    () => (partnerOn ? loadPartnerHistory() : Promise.resolve<PartnerSetOnLift[]>([])),
    [partnerOn],
  );
  const partnerSetsBySessionExercise = useMemo(
    () => partnerSetsBySection((allPartnerSets ?? []).filter((row) => row.sessionId === id)),
    [allPartnerSets, id],
  );
  const partnerLastByExercise = useMemo(
    () => (partnerName ? partnerLastTimes(allPartnerSets ?? [], partnerName, id) : new Map()),
    [allPartnerSets, partnerName, id],
  );
  const viewingPartner = partnerName !== null && lifter === "partner";

  const setCompletedAtBySessionExerciseId = useMemo(() => {
    const map = new Map<string, Date[]>();
    for (const set of resolveCurrentRows(rawSets ?? []).filter((s) => !s.deletedAt)) {
      const times = map.get(set.sessionExerciseId) ?? [];
      times.push(set.completedAt);
      map.set(set.sessionExerciseId, times);
    }
    return map;
  }, [rawSets]);

  // Issue #156: a workout with nothing logged has nothing to finish — the
  // only thing to do with it is cancel, so Finish asks to discard it (#992).
  const hasLoggedSets = useMemo(
    () => [...setCompletedAtBySessionExerciseId.values()].some((times) => times.length > 0),
    [setCompletedAtBySessionExerciseId],
  );
  // Cardio being timed is logged by finishing, so it's something to save too.
  const canFinish = hasLoggedSets || liveMode !== null;

  const workingSetCountBySessionExerciseId = useMemo(() => {
    const map = new Map<string, number>();
    for (const set of resolveCurrentRows(rawSets ?? [])) {
      if (set.deletedAt || set.kind === "warmup") continue;
      map.set(set.sessionExerciseId, (map.get(set.sessionExerciseId) ?? 0) + 1);
    }
    return map;
  }, [rawSets]);

  // Starter sets (issue #992): a main lift never done before plans the
  // default set count and a rep range where the routine gives no target.
  const liftIdsKey = [...new Set(mainItems.map((se) => se.exerciseId))].sort().join(",");
  const freshExerciseIds = useLiveQuery(
    () => exercisesWithoutHistory(liftIdsKey ? liftIdsKey.split(",") : [], id),
    [liftIdsKey, id],
  );
  const starterSetCount = defaultSetCount(settings);
  const starterByExerciseId = useMemo(() => {
    const map = new Map<string, StarterSets>();
    for (const exerciseId of freshExerciseIds ?? []) {
      const exercise = exerciseById.get(exerciseId);
      if (!exercise || isCardioExercise(exercise)) continue;
      // A custom rule plans its own sets and reps.
      const target = targetByExerciseId.get(exerciseId);
      if (target && ruleOf(target) !== null) continue;
      map.set(exerciseId, starterSets(exercise, starterSetCount));
    }
    return map;
  }, [freshExerciseIds, exerciseById, targetByExerciseId, starterSetCount]);

  // A main exercise is done once its working sets are: warm-up sets, from
  // the ⋯ menu or a set switched to one, ride on top of the routine's
  // target rather than counting toward it. A warm-up block's exercises log
  // nothing but warm-ups, so there every set counts.
  const focusCandidates = useMemo<FocusViewExercise[]>(() => {
    const warmupIds = new Set(warmupItems.map((se) => se.id));
    return sessionExercises.map((se) => {
      const target = targetByExerciseId.get(se.exerciseId);
      const isWarmupItem = warmupIds.has(se.id);
      return {
        id: se.id,
        name: (() => {
          const exercise = exerciseById.get(se.exerciseId);
          return exercise ? exerciseDisplayName(exercise) : "Exercise";
        })(),
        loggedSetCount: isWarmupItem
          ? (setCompletedAtBySessionExerciseId.get(se.id)?.length ?? 0)
          : (workingSetCountBySessionExerciseId.get(se.id) ?? 0),
        targetSetCount: isWarmupItem
          ? plannedSetCountFor(se, target)
          : (dprVolumeSets(dprContext, se.exerciseId, target) ??
            target?.targetSets ??
            starterByExerciseId.get(se.exerciseId)?.sets ??
            null),
      };
    });
  }, [
    sessionExercises,
    warmupItems,
    exerciseById,
    setCompletedAtBySessionExerciseId,
    workingSetCountBySessionExerciseId,
    targetByExerciseId,
    starterByExerciseId,
    dprContext,
  ]);

  // A finished exercise's working sets on one line, and which exercise was
  // logged to last: that one stays open so its last set can still be fixed.
  const { doneSummaryById, lastLoggedExerciseId } = useMemo(() => {
    const live = resolveCurrentRows(rawSets ?? []).filter((set) => !set.deletedAt);
    const bySection = new Map<string, SetRow[]>();
    let latest: SetRow | null = null;
    for (const set of live) {
      if (!latest || set.completedAt > latest.completedAt) latest = set;
      if (set.kind === "warmup") continue;
      const list = bySection.get(set.sessionExerciseId) ?? [];
      list.push(set);
      bySection.set(set.sessionExerciseId, list);
    }
    const summaries = new Map<string, string>();
    for (const [sectionId, list] of bySection) {
      const line = lastTimeLine(
        list
          .sort((a, b) => a.setIndex - b.setIndex)
          .map((set) => ({
            weight: set.weight == null ? null : Number(set.weight),
            reps: set.reps,
          })),
      );
      if (line) summaries.set(sectionId, line);
    }
    return { doneSummaryById: summaries, lastLoggedExerciseId: latest?.sessionExerciseId ?? null };
  }, [rawSets]);
  const foldedDoneIds = useMemo(() => {
    const ids = new Set<string>();
    for (const candidate of focusCandidates) {
      if (candidate.id === lastLoggedExerciseId || openedDoneIds.has(candidate.id)) continue;
      if (supersetLabelById.has(candidate.id)) continue;
      if (isFocusExerciseComplete(candidate)) ids.add(candidate.id);
    }
    return ids;
  }, [focusCandidates, lastLoggedExerciseId, openedDoneIds, supersetLabelById]);

  // Issue #232: once every planned set is logged the lifter is at the bottom
  // of the page, so Finish is offered there too. Warm-ups don't count, same
  // as the last-set rest rule, unless the workout is nothing but warm-ups.
  const allSetsLogged = useMemo(() => {
    const mainIds = new Set(mainItems.map((se) => se.id));
    const main = focusCandidates.filter((candidate) => mainIds.has(candidate.id));
    return hasLoggedSets && isWorkoutComplete(main.length > 0 ? main : focusCandidates);
  }, [mainItems, focusCandidates, hasLoggedSets]);

  // Partner mode's switch counts (issue #891): working sets logged against
  // the plan, yours and theirs. The partner side lists the main strength
  // lifts; cardio and warm-ups stay yours.
  const partnerItems = useMemo(
    () =>
      mainItems.filter((se) => {
        const exercise = exerciseById.get(se.exerciseId);
        return !exercise || (!isCardioExercise(exercise) && !isWarmupExercise(exercise));
      }),
    [mainItems, exerciseById],
  );
  const myWorkingSetCount = useMemo(
    () =>
      partnerItems.reduce((n, se) => n + (workingSetCountBySessionExerciseId.get(se.id) ?? 0), 0),
    [partnerItems, workingSetCountBySessionExerciseId],
  );
  const partnerSetCount = useMemo(
    () =>
      partnerItems.reduce((n, se) => n + (partnerSetsBySessionExercise.get(se.id)?.length ?? 0), 0),
    [partnerItems, partnerSetsBySessionExercise],
  );
  const plannedWorkingSetCount = useMemo(() => {
    let total = 0;
    for (const se of partnerItems) {
      const target = focusCandidates.find((c) => c.id === se.id)?.targetSetCount;
      if (target == null) return null;
      total += target;
    }
    return total > 0 ? total : null;
  }, [partnerItems, focusCandidates]);

  const warmupComplete = useMemo(() => {
    const warmupIds = new Set(warmupItems.map((se) => se.id));
    return isWarmupComplete(focusCandidates.filter((candidate) => warmupIds.has(candidate.id)));
  }, [warmupItems, focusCandidates]);

  // When the main workout started: its first logged set ends the warm-up timer.
  const mainStartedAt = useMemo(() => {
    let earliest: Date | null = null;
    for (const se of mainItems) {
      for (const at of setCompletedAtBySessionExerciseId.get(se.id) ?? []) {
        if (!earliest || at < earliest) earliest = at;
      }
    }
    return earliest;
  }, [mainItems, setCompletedAtBySessionExerciseId]);

  const defaultRestSeconds = Number(settings.defaultRestSeconds) || 90;
  // Pace is about the lifting — warm-ups have their own timer.
  const paceExercises = useMemo<PaceExercise[]>(
    () =>
      mainItems.map((se) => {
        const target = targetByExerciseId.get(se.exerciseId);
        const targetSets =
          dprVolumeSets(dprContext, se.exerciseId, target) ??
          target?.targetSets ??
          starterByExerciseId.get(se.exerciseId)?.sets ??
          null;
        return {
          exerciseId: se.exerciseId,
          targetSetCount: plannedSetCountFor(se, { targetSets }),
          restSeconds: se.restSeconds ?? target?.targetRestSeconds ?? defaultRestSeconds,
          setCompletedAt: setCompletedAtBySessionExerciseId.get(se.id) ?? [],
        };
      }),
    [
      mainItems,
      targetByExerciseId,
      starterByExerciseId,
      setCompletedAtBySessionExerciseId,
      defaultRestSeconds,
      dprContext,
    ],
  );

  const paceExerciseIds = useMemo(() => mainItems.map((se) => se.exerciseId), [mainItems]);
  const paceCalibration = usePaceCalibration(session, paceExerciseIds);

  // Co-op (issue #976): this workout's summary for the group, built only
  // while it's in one, and everyone else's back.
  const activeCoop = useActiveCoop();
  const inCoop = coopBelongsTo(activeCoop, id, session?.routineId ?? null);
  const liveSetIds = useMemo(
    () =>
      resolveCurrentRows(rawSets ?? [])
        .filter((set) => !set.deletedAt)
        .map((set) => set.id),
    [rawSets],
  );
  const coopRecords = useLiveQuery(async () => {
    if (!inCoop || liveSetIds.length === 0) return [];
    const setIds = new Set(liveSetIds);
    const rows = await db.personalRecords
      .where("exerciseId")
      .anyOf(mainItems.map((se) => se.exerciseId))
      .toArray();
    return rows.filter((row) => row.setId !== null && setIds.has(row.setId));
  }, [inCoop, liveSetIds.join(","), mainItems]);
  const coopState = useMemo(() => {
    if (!inCoop || !session) return null;
    const plannedById = new Map(focusCandidates.map((c) => [c.id, c.targetSetCount]));
    const itemById = new Map(mainItems.map((se) => [se.id, se]));
    return buildCoopState({
      units: settings.units,
      items: mainItems.filter((se) => {
        const exercise = exerciseById.get(se.exerciseId);
        return !exercise || !isCardioExercise(exercise);
      }),
      exerciseById,
      sets: resolveCurrentRows(rawSets ?? []).filter((set) => !set.deletedAt),
      plannedById,
      restSecondsFor: (sessionExerciseId) => {
        const se = itemById.get(sessionExerciseId);
        return (
          se?.restSeconds ??
          (se ? targetByExerciseId.get(se.exerciseId)?.targetRestSeconds : null) ??
          defaultRestSeconds
        );
      },
      finished: session.endedAt != null,
      records: coopRecords ?? [],
    });
  }, [
    inCoop,
    session,
    focusCandidates,
    mainItems,
    settings.units,
    exerciseById,
    rawSets,
    targetByExerciseId,
    defaultRestSeconds,
    coopRecords,
  ]);
  const coop = useCoopLive(id, session?.routineId ?? null, coopState);
  const coopMates = coopFriends(coop.view);
  const [crewOpen, setCrewOpen] = useState(false);
  const coopKeyById = useMemo(() => {
    const map = new Map<string, string>();
    for (const se of mainItems) {
      const exercise = exerciseById.get(se.exerciseId);
      if (exercise) map.set(se.id, coopLiftKey(exercise));
    }
    return map;
  }, [mainItems, exerciseById]);

  // Issue #231: no rest after the workout's final set — there's no next set
  // to rest for. Warm-ups don't count; they have their own timer. In a
  // superset (issue #228) the rest comes after each round, not each set, and
  // focus mode moves on to the next exercise in the round by itself.
  function handleSetLogged(itemId: string, restSeconds: number, remainingPlannedSets: number) {
    // Partner mode (issue #891): your set done, it's the partner's turn.
    if (partnerName) {
      setTurnLiftId(itemId);
      setLifter("partner");
    }
    // The set's time (issue #634) went into the set just saved.
    setTimer.clear();
    const mainIds = new Set(mainItems.map((se) => se.id));
    const others = focusCandidates.filter(
      (candidate) => candidate.id !== itemId && mainIds.has(candidate.id),
    );
    if (isLastRemainingSet(remainingPlannedSets, others)) {
      // A rest still counting down from an earlier set would push "Time for
      // your next set" with nothing left to do.
      restTimer.skip();
      return;
    }
    const candidateById = new Map(focusCandidates.map((candidate) => [candidate.id, candidate]));
    const followUp = supersetFollowUp(mainItems, itemId, (id) => {
      if (id === itemId) return remainingPlannedSets === 0;
      const candidate = candidateById.get(id);
      return candidate != null && isFocusExerciseComplete(candidate);
    });
    // A rest of 0 is the ⋯ menu's "Off" (issue #271).
    if (followUp.rest && restSeconds > 0) restTimer.start(restSeconds);
    else restTimer.skip();
    setNextSetHintId(followUp.nextId ?? itemId);
    if (focusMode && followUp.nextId) {
      const nextIndex = sessionExercises.findIndex((se) => se.id === followUp.nextId);
      if (nextIndex !== -1) setFocusedIndex(nextIndex);
    }
  }

  // The exercise a Start set tap is for: the focused one, or else the one
  // the lifter is presumably on (resolveNextSetExerciseIndex).
  function cueTempoForNextSet(): { sessionExerciseId: string; tempo: Tempo } | null {
    if (!tempoCuesOn) return null;
    const item = focusMode
      ? focusedItem
      : sessionExercises[
          resolveNextSetExerciseIndex(focusCandidates, {
            hintId: nextSetHintId,
            lastLoggedId: lastLoggedExerciseId,
          })
        ];
    if (!item || mutedCueIds.has(item.id)) return null;
    const tempo = parseTempo(item.tempo);
    return tempo ? { sessionExerciseId: item.id, tempo } : null;
  }

  function startSet() {
    const arm = cueTempoForNextSet();
    setCueArm(arm);
    if (arm) {
      // Inside the tap: iOS only lets a page start audio from a user gesture.
      unlockTempoCueAudio(cueStyle, countReps);
      setTimer.start(SET_READY_SECONDS);
    } else {
      setTimer.start();
    }
  }

  function toggleCueMute(sessionExerciseId: string) {
    const muting = !mutedCueIds.has(sessionExerciseId);
    setMutedCueIds((current) => {
      const next = new Set(current);
      if (muting) next.add(sessionExerciseId);
      else next.delete(sessionExerciseId);
      return next;
    });
    if (muting && cueArm?.sessionExerciseId === sessionExerciseId) setCueArm(null);
  }

  // The rest timer has the bottom bar while it runs; otherwise, with the
  // working set timer on (issue #634), the set timer has it until the
  // workout's sets are all logged.
  function timerBar(aboveTabBar: boolean) {
    if (liveMode === "row")
      return <LiveCardioPill aboveTabBar={aboveTabBar} onStop={stopLiveRow} />;
    if (restTimer.active) {
      return (
        <RestTimerBar
          timer={restTimer}
          aboveTabBar={aboveTabBar}
          onStartSet={setTimerOn ? startSet : undefined}
        />
      );
    }
    if (!setTimerOn || !isActive) return null;
    if (allSetsLogged && setTimer.phase === "idle") return null;
    return (
      <SetTimerBar
        timer={setTimer}
        onStart={startSet}
        cueTempo={tempoCuesOn ? (cueArm?.tempo ?? null) : null}
        cueReps={cueReps}
        aboveTabBar={aboveTabBar}
      />
    );
  }

  const clampedFocusedIndex = Math.min(focusedIndex, Math.max(0, sessionExercises.length - 1));
  const focusedItem = sessionExercises[clampedFocusedIndex];

  function handleSetFocusMode(next: boolean) {
    if (next && !focusMode) setFocusedIndex(resolveFocusedExerciseIndex(focusCandidates));
    setFocusMode(next);
  }
  const exitFocusMode = useCallback(() => setFocusMode(false), []);

  const currentNotes = notes ?? session?.notes ?? "";
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const notesTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNotes = useRef<string | null>(null);

  const notFound = session === null || session?.deletedAt != null;
  useEffect(() => {
    if (notFound) router.replace("/workout");
  }, [notFound, router]);

  // Picking several exercises at once adds them as one superset (issue #269).
  async function handleAddExercises(exerciseIds: readonly string[]) {
    await addExerciseItems(
      "sessionExercises",
      mainItems,
      sessionExercises.length,
      exerciseIds,
      ({ exerciseId, position, supersetGroup, now, deviceId }) => ({
        id: uuidv7(),
        userId,
        sessionId: id,
        exerciseId,
        position,
        supersetGroup,
        notes: null,
        stickyNote: null,
        restSeconds: null,
        warmupSets: null,
        updatedAt: now,
        deviceId,
        deletedAt: null,
        serverSeq: 0,
      }),
    );
    setPickerOpen(false);
  }

  function applySupersetChanges(changes: readonly SupersetChange[]) {
    return applyItemSupersetChanges("sessionExercises", mainItems, changes);
  }

  // The main exercises reuse their own positions, so warm-ups stay put.
  function handleFormSuperset(selectedIds: readonly string[], editingIds: readonly string[]) {
    return formSupersetIn("sessionExercises", mainItems, selectedIds, editingIds);
  }

  // Only offered before a set is logged: logged sets belong to the exercise
  // they were lifted on, and they're append-only (ADR-003).
  async function handleReplaceExercise(itemId: string, exerciseId: string) {
    const item = rawSessionExercises?.find((se) => se.id === itemId);
    setReplacingId(null);
    if (!item) return;
    const deviceId = await getDeviceId();
    await mutate("sessionExercises", {
      ...item,
      exerciseId,
      notes: null,
      stickyNote: null,
      restSeconds: null,
      warmupSets: null,
      addedSets: null,
      skippedSetIndices: null,
      // The tempo was set for the lift being replaced (issue #845).
      tempo: null,
      updatedAt: new Date(),
      deviceId,
    });
  }

  async function handleRemoveExercise(itemId: string) {
    const item = rawSessionExercises?.find((se) => se.id === itemId);
    if (!item) return;
    // Removing takes every logged set with it (issue #492), so ask first
    // once anything is logged; an untouched exercise goes in one tap.
    // A partner's sets on it go too (issue #891).
    const loggedCount =
      (setCompletedAtBySessionExerciseId.get(itemId)?.length ?? 0) +
      (partnerSetsBySessionExercise.get(itemId)?.length ?? 0);
    if (loggedCount > 0) {
      const exercise = exerciseById.get(item.exerciseId);
      const name = exercise ? exerciseDisplayName(exercise) : "this exercise";
      const sets = loggedCount === 1 ? "its logged set" : `its ${loggedCount} logged sets`;
      if (!confirm(`Remove ${name}? This deletes ${sets} from the workout.`)) return;
    }
    const deviceId = await getDeviceId();
    await mutate("sessionExercises", {
      ...item,
      deletedAt: new Date(),
      updatedAt: new Date(),
      deviceId,
    });
    await applySupersetChanges(normalizeSupersets(mainItems.filter((se) => se.id !== itemId)));
  }

  // Warm-ups and the main exercises are rearranged within their own block:
  // warm-ups always display first (issue #59).
  function reorderGroupOf(itemId: string): SessionExerciseRow[] {
    return warmupItems.some((se) => se.id === itemId) ? warmupItems : mainItems;
  }

  async function handleReorder(itemId: string, orderedIds: string[]) {
    const group = reorderGroupOf(itemId);
    const focusedId = sessionExercises[clampedFocusedIndex]?.id;
    await reorderItemsIn("sessionExercises", group, orderedIds);
    // Focus view follows the exercise it was on, not the index.
    if (focusMode && focusedId) {
      const reordered =
        group === warmupItems
          ? [...orderedIds, ...mainItems.map((se) => se.id)]
          : [...warmupItems.map((se) => se.id), ...orderedIds];
      const index = reordered.indexOf(focusedId);
      if (index !== -1) setFocusedIndex(index);
    }
  }

  // Notes save as they're typed (issue #987), a moment after the last
  // keystroke, and at once on blur or when the app goes to the background,
  // so a refresh mid-note keeps it.
  async function saveNotes(text: string) {
    const current = sessionRef.current;
    if (!current) return;
    const value = text.trim() || null;
    if (value === (current.notes ?? null)) return;
    const deviceId = await getDeviceId();
    await mutate("sessions", { ...current, notes: value, updatedAt: new Date(), deviceId });
  }
  const flushNotesRef = useRef<() => Promise<void>>(async () => {});
  flushNotesRef.current = async () => {
    if (notesTimer.current) clearTimeout(notesTimer.current);
    notesTimer.current = null;
    const text = pendingNotes.current;
    pendingNotes.current = null;
    if (text !== null) await saveNotes(text);
  };
  function handleNotesChange(text: string) {
    setNotes(text);
    pendingNotes.current = text;
    if (notesTimer.current) clearTimeout(notesTimer.current);
    notesTimer.current = setTimeout(() => void flushNotesRef.current(), NOTES_SAVE_DELAY_MS);
  }
  useEffect(() => {
    const flush = () => void flushNotesRef.current();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  async function handleFinalize() {
    if (!session || !canFinish) return;
    setFinalizing(true);
    try {
      // A note typed a moment ago is saved first, and finishing builds on
      // the saved row so it can't put the old note back (issue #987).
      await flushNotesRef.current();
      // Cardio still being timed is logged, not lost (issue #1040).
      const live = getLiveCardio();
      let endedAt: Date | undefined;
      if (live?.sessionId === session.id) {
        const now = Date.now();
        const stopped = live.stopped ? live : stopLive(live, now);
        setLiveCardio(stopped);
        endedAt = await logLiveCardio(userId, stopped, now);
        // A row's set is saved now, so a second try mustn't log it again.
        if (!stopped.full) setLiveCardio(null);
      }
      const { cancelled } = await finalizeSession(
        (await db.sessions.get(session.id)) ?? session,
        db,
        fetch,
        endedAt,
      );
      clearLiveCardio(session.id);
      // A rest still counting down would otherwise push "Time for your
      // next set" after the workout is over.
      restTimer.skip();
      setTimer.clear();
      if (cancelled) router.replace("/workout");
    } finally {
      setFinalizing(false);
    }
  }

  // The pill's stop: the row logs it, so the row has to be on screen.
  function stopLiveRow() {
    const live = getLiveCardio();
    if (!live) return;
    if (viewingPartner) setLifter("me");
    if (focusMode) {
      const index = sessionExercises.findIndex((se) => se.id === live.sessionExerciseId);
      if (index !== -1) setFocusedIndex(index);
    }
    updateLiveCardio((state) => stopLive(state, Date.now()));
  }

  async function handleCancel() {
    if (!session) return;
    const message = hasLoggedSets
      ? "Discard this workout? Logged sets will not be saved."
      : "Discard this workout?";
    if (!confirm(message)) return;
    setCancelling(true);
    try {
      await cancelSession(session);
      void coop.leave();
      restTimer.skip();
      setTimer.clear();
      clearLiveCardio(session.id);
      // Replace, not push: the cancelled session's URL shouldn't stay in
      // history for Back to land on.
      router.replace("/workout");
    } finally {
      setCancelling(false);
    }
  }

  if (session === undefined || rawSessionExercises === undefined || notFound) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }

  if (session.endedAt) {
    return <SessionSummary session={session} sessionExercises={sessionExercises} />;
  }

  const liveItem = sessionExercises.find((se) => se.id === getLiveCardio()?.sessionExerciseId);
  const liveExercise = liveItem && exerciseById.get(liveItem.exerciseId);

  const excludeExerciseIds = new Set(sessionExercises.map((se) => se.exerciseId));

  function openPicker() {
    setSuggestedExerciseIds([]);
    setPickerOpen(true);
    // Only ad hoc workouts: a routine already says what to do.
    if (session?.routineId) return;
    void suggestExercisesFromDb(userId, [...excludeExerciseIds]).then(setSuggestedExerciseIds);
  }

  // A partner's sets count too (issue #891): replacing the lift would move
  // them onto the new one.
  function hasLogged(itemId: string) {
    return (
      (setCompletedAtBySessionExerciseId.get(itemId)?.length ?? 0) > 0 ||
      (partnerSetsBySessionExercise.get(itemId)?.length ?? 0) > 0
    );
  }

  function injuryFor(exercise: ExerciseRow | undefined): ExerciseInjury | null {
    if (!exercise || openInjuries.length === 0) return null;
    const checkins = injuryData?.checkins ?? [];
    const guidance = exerciseInjuryGuidance(exercise, openInjuries, today, (injury) =>
      todaysPain(checkins, injury.id, today),
    );
    if (!guidance) return null;
    return {
      label: injuryAreaLabel(guidance.injury.area, guidance.injury.side),
      hit: guidance.hit,
      rule: guidance.rule,
      units: settings.units,
      pain: todaysPain(checkins, guidance.injury.id, today),
    };
  }

  // Replacing an affected exercise lists swaps that spare the injury first,
  // unless injury suggestions are off (issue #731).
  const injuryHints = showsInjuryHints(settings);
  const replacingExercise = replacingId
    ? exerciseById.get(sessionExercises.find((se) => se.id === replacingId)?.exerciseId ?? "")
    : undefined;
  const replacingInjuries = replacingExercise
    ? openInjuries.filter((injury) => exerciseInjuryGuidance(replacingExercise, [injury], today))
    : [];
  // Swaps an injury's rule says to avoid stay out of the list too (issue #724).
  const avoidIds = openInjuries.flatMap((injury) =>
    parseInjuryRules(injury.exerciseRules)
      .filter((rule) => rule.effect === "avoid")
      .map((rule) => rule.exerciseId),
  );

  function renderExercise(item: (typeof sessionExercises)[number], large = false) {
    const exercise = exerciseById.get(item.exerciseId);
    const target = targetByExerciseId.get(item.exerciseId);
    // Nothing to rearrange in a block of one.
    const canReorder = reorderGroupOf(item.id).length > 1;
    const onNameLongPress = canReorder
      ? (start: LongPressStart) => setReordering({ itemId: item.id, start })
      : undefined;
    const reorderActions = canReorder
      ? [reorderExercisesAction(() => setReordering({ itemId: item.id, start: null }))]
      : [];
    if (exercise && isWarmupExercise(exercise)) {
      return (
        <WarmupExerciseSection
          key={item.id}
          userId={userId}
          item={item}
          exercise={exercise}
          target={target}
          large={large}
          onNameLongPress={onNameLongPress}
          actions={[
            ...reorderActions,
            preferencesAction(item.exerciseId, router.push),
            removeExerciseAction(() => void handleRemoveExercise(item.id)),
          ]}
        />
      );
    }
    if (exercise && isCardioExercise(exercise)) {
      return (
        <CardioExerciseSection
          key={item.id}
          userId={userId}
          item={item}
          exercise={exercise}
          target={target}
          settings={settings}
          large={large}
          onSetLogged={(restSeconds, remainingPlannedSets) =>
            handleSetLogged(item.id, restSeconds, remainingPlannedSets)
          }
          onLiveStart={() => {
            restTimer.skip();
            setTimer.clear();
          }}
          onNameLongPress={onNameLongPress}
          actions={[
            ...(hasLogged(item.id) ? [] : [replaceExerciseAction(() => setReplacingId(item.id))]),
            ...supersetActions(
              mainItems,
              mainItems.findIndex((se) => se.id === item.id),
              (changes) => void applySupersetChanges(changes),
              () => setSupersetFromId(item.id),
            ),
            ...reorderActions,
            preferencesAction(item.exerciseId, router.push),
            removeExerciseAction(() => void handleRemoveExercise(item.id)),
          ]}
        />
      );
    }
    return (
      <SessionExerciseSection
        key={item.id}
        sessionId={id}
        userId={userId}
        item={item}
        exercise={exercise}
        target={target}
        settings={settings}
        dpr={
          dprContext
            ? dprCallFor(
                dprContext,
                item.exerciseId,
                target,
                session?.intensity,
                item.tempo ?? null,
                session ? (session.gymId ?? null) : undefined,
              )
            : null
        }
        volumeSets={dprVolumeSets(dprContext, item.exerciseId, target)}
        starter={starterByExerciseId.get(item.exerciseId) ?? null}
        rule={
          ruleSnapshot
            ? ruleCallFor({
                snapshot: ruleSnapshot,
                exerciseId: item.exerciseId,
                target,
                exercise,
                settings,
                gymId: session ? (session.gymId ?? null) : undefined,
              })
            : null
        }
        large={large}
        supersetLabel={supersetLabelById.get(item.id) ?? null}
        workSeconds={setTimerOn ? setTimer.workSeconds : undefined}
        tempoCues={
          tempoCuesOn
            ? {
                muted: mutedCueIds.has(item.id),
                onToggle: () => toggleCueMute(item.id),
                onNextSetReps: reportCueReps,
              }
            : null
        }
        onTempoSet={() => setNextSetHintId(item.id)}
        onSetLogged={(restSeconds, remainingPlannedSets) =>
          handleSetLogged(item.id, restSeconds, remainingPlannedSets)
        }
        onNameLongPress={onNameLongPress}
        injury={injuryFor(exercise)}
        onInjurySwap={hasLogged(item.id) ? undefined : () => setReplacingId(item.id)}
        coopLines={
          coopMates.length > 0 && coopKeyById.has(item.id) ? (
            <CoopLiftLines
              friends={coopMates}
              liftKey={coopKeyById.get(item.id) as string}
              units={settings.units}
              onOpen={() => setCrewOpen(true)}
            />
          ) : null
        }
        actions={[
          ...(hasLogged(item.id) ? [] : [replaceExerciseAction(() => setReplacingId(item.id))]),
          // Supersets are among the main exercises only (warm-ups return above).
          ...supersetActions(
            mainItems,
            mainItems.findIndex((se) => se.id === item.id),
            (changes) => void applySupersetChanges(changes),
            () => setSupersetFromId(item.id),
          ),
          ...reorderActions,
          ...prpRotationActions(dprContext, settings, item.exerciseId),
          preferencesAction(item.exerciseId, router.push),
          removeExerciseAction(() => void handleRemoveExercise(item.id)),
        ]}
      />
    );
  }

  return (
    // route-fade: eases the swap from "Loading…" to the workout itself.
    <main
      className="route-fade flex flex-1 flex-col gap-4 px-4 py-4"
      onPointerDownCapture={primeRestAlertAudio}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <RoutineIconTileById routineId={session.routineId} />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold tracking-tight">
              {session.name ?? "Workout"}
            </h1>
            <p className="text-sm tabular-nums text-zinc-500 dark:text-zinc-500">
              Started{" "}
              {session.startedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </p>
          </div>
        </div>
        {/* Issue #321: Finish is the header's only workout action (beside the
            injury report button, #627, and the Focus switch, #854);
            discarding the workout lives at the bottom of the page, away from it. */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setReportingInjury(true)}
            aria-label="Report an injury"
            className="press flex h-11 w-11 items-center justify-center rounded-full bg-zinc-200/70 dark:bg-zinc-800"
          >
            <Bandage className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
          {partnerOn && !partnerName && (
            <button
              type="button"
              onClick={() => setPartnerPickerOpen(true)}
              aria-label="Add a partner"
              className="press flex h-11 w-11 items-center justify-center rounded-full bg-zinc-200/70 dark:bg-zinc-800"
            >
              <UsersRound className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          {sessionExercises.length > 0 && (
            <button
              type="button"
              aria-pressed={focusMode}
              aria-label="Focus"
              onClick={() => handleSetFocusMode(!focusMode)}
              className={`press flex h-11 w-11 items-center justify-center rounded-full ${
                focusMode ? "bg-accent text-accent-foreground" : "bg-zinc-200/70 dark:bg-zinc-800"
              }`}
            >
              <Focus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          {/* Always there, so there's a way out from the start (#992); with
              nothing logged there's nothing to save, so it asks to discard. */}
          <button
            type="button"
            onClick={() => void (canFinish ? handleFinalize() : handleCancel())}
            disabled={finalizing || cancelling}
            className="press min-h-11 rounded-full bg-accent px-4 text-base font-semibold text-accent-foreground disabled:opacity-50"
          >
            Finish
          </button>
        </div>
      </div>

      {uncheckedInjuries.length > 0 && injuryData && (
        <section
          aria-label="Pain check-in"
          className="flex flex-col gap-2 rounded-xl border border-orange-300 p-3 dark:border-orange-800"
        >
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            How's it feeling today? Jim uses this to suggest going light, swapping or skipping.
          </p>
          <PainCheckin injuries={uncheckedInjuries} checkins={injuryData.checkins} today={today} />
        </section>
      )}

      {showsPaceTracker(settings) ? (
        <PaceTracker
          startedAt={session.startedAt}
          exercises={paceExercises}
          calibration={paceCalibration}
          marks={coopMates.length > 0 ? <CoopBarMarks friends={coopMates} /> : null}
          onMarksTap={coopMates.length > 0 ? () => setCrewOpen(true) : undefined}
        />
      ) : (
        coopMates.length > 0 && (
          <CoopProgressBar
            done={coopState?.setsDone ?? 0}
            planned={coopState?.setsPlanned ?? null}
            friends={coopMates}
            onOpen={() => setCrewOpen(true)}
          />
        )
      )}

      {partnerName && (
        <LifterSwitch
          partnerName={partnerName}
          value={lifter}
          onChange={setLifter}
          myCount={myWorkingSetCount}
          partnerCount={partnerSetCount}
          plannedCount={plannedWorkingSetCount}
          restRemaining={restTimer.active ? restTimer.remaining : null}
          onEditPartner={() => setPartnerPickerOpen(true)}
        />
      )}

      {viewingPartner && partnerName ? (
        <div className="flex flex-col gap-3">
          {partnerItems.map((item) => {
            const exercise = exerciseById.get(item.exerciseId);
            const candidate = focusCandidates.find((c) => c.id === item.id);
            const logged = partnerSetsBySessionExercise.get(item.id) ?? [];
            return (
              <PartnerExerciseCard
                key={item.id}
                turnId={item.id}
                name={exercise ? exerciseDisplayName(exercise) : "Exercise"}
                units={settings.units}
                logged={logged}
                lastTime={partnerLastByExercise.get(item.exerciseId) ?? []}
                plannedCount={Math.max(
                  candidate?.targetSetCount ?? 0,
                  candidate?.loggedSetCount ?? 0,
                  1,
                )}
                onLog={async (values) => {
                  await logPartnerSet({
                    userId,
                    sessionId: id,
                    sessionExerciseId: item.id,
                    partnerName,
                    ...values,
                  });
                  // Their set saved, it's your turn.
                  setTurnLiftId(item.id);
                  setLifter("me");
                }}
                onUnlog={(row) => unlogPartnerSet(row)}
              />
            );
          })}
        </div>
      ) : focusMode && focusedItem ? (
        <FocusView
          title={session.name ?? "Workout"}
          titleIcon={<RoutineIconById routineId={session.routineId} />}
          exercises={focusCandidates}
          index={clampedFocusedIndex}
          onIndexChange={(i) =>
            setFocusedIndex(Math.min(Math.max(0, i), sessionExercises.length - 1))
          }
          onExit={exitFocusMode}
          headerAction={
            // Issue #261: once everything is logged, Finish lives in the
            // "Up next" spot at the bottom instead of the top bar. Discard
            // isn't offered here at all (issue #321): it would share a bar
            // with the ✕ that only closes Focus.
            hasLoggedSets && !allSetsLogged ? (
              <button
                type="button"
                onClick={() => void handleFinalize()}
                disabled={finalizing || cancelling}
                className="min-h-11 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
              >
                Finish
              </button>
            ) : undefined
          }
          footer={timerBar(false)}
          finishAction={
            allSetsLogged ? (
              <button
                type="button"
                onClick={() => void handleFinalize()}
                disabled={finalizing || cancelling}
                className="min-h-14 flex-1 rounded-xl bg-accent px-4 text-lg font-semibold text-accent-foreground disabled:opacity-50"
              >
                Finish workout
              </button>
            ) : undefined
          }
        >
          {renderExercise(focusedItem, true)}
        </FocusView>
      ) : (
        <div className="flex flex-col gap-3">
          {warmupItems.length > 0 && (
            <WarmupBlock
              startedAt={session.startedAt}
              targetMinutes={warmupTargetMinutes}
              endedAt={mainStartedAt}
              complete={warmupComplete}
            >
              {warmupItems.map((item) => renderExercise(item))}
            </WarmupBlock>
          )}
          {mainItems.map((item) => {
            // Flat and keyed by item so linking mid-workout doesn't remount
            // an exercise and drop what's typed into it.
            const label = supersetLabelById.get(item.id);
            const startsSuperset = supersetLetterByFirstId.get(item.id);
            return (
              <div
                key={item.id}
                data-turn-lift={item.id}
                className={`flex flex-col gap-1 ${label ? "border-l-4 border-l-accent pl-2" : ""}`}
              >
                {startsSuperset && (
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
                    Superset {startsSuperset} · rest after each round
                  </p>
                )}
                {foldedDoneIds.has(item.id) ? (
                  <DoneExerciseRow
                    name={focusCandidates.find((c) => c.id === item.id)?.name ?? "Exercise"}
                    summary={doneSummaryById.get(item.id) ?? null}
                    onOpen={() => setOpenedDoneIds((ids) => new Set(ids).add(item.id))}
                  />
                ) : (
                  renderExercise(item)
                )}
              </div>
            );
          })}
          {allSetsLogged && (
            <button
              type="button"
              onClick={() => void handleFinalize()}
              disabled={finalizing || cancelling}
              className="min-h-14 rounded-xl bg-accent px-4 text-lg font-semibold text-accent-foreground disabled:opacity-50"
            >
              Finish workout
            </button>
          )}
        </div>
      )}

      {sessionExercises.length === 0 && (
        <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-500">
          No exercises yet.
        </p>
      )}

      <button
        type="button"
        onClick={openPicker}
        className="min-h-11 rounded-lg border border-zinc-300 px-4 py-3 text-base font-medium text-zinc-950 dark:border-zinc-700 dark:text-zinc-50"
      >
        Add exercise
      </button>

      <label className="flex flex-col gap-1 text-xs font-medium">
        Session notes
        <textarea
          value={currentNotes}
          onChange={(event) => handleNotesChange(event.target.value)}
          onBlur={() => void flushNotesRef.current()}
          rows={2}
          // Grows with the note, so a long one is never hidden (issue #987).
          className="field-sizing-content min-h-16 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
        />
      </label>

      <button
        type="button"
        onClick={() => void handleCancel()}
        disabled={finalizing || cancelling}
        className="min-h-11 self-center px-4 text-sm font-medium text-red-600 disabled:opacity-50 dark:text-red-500"
      >
        Discard workout
      </button>

      {pickerOpen && (
        <ExercisePicker
          userId={userId}
          excludeExerciseIds={excludeExerciseIds}
          suggestedExerciseIds={suggestedExerciseIds}
          onPick={handleAddExercises}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {replacingId && (
        <ExercisePicker
          userId={userId}
          mode="replace"
          excludeExerciseIds={excludeExerciseIds}
          spare={
            injuryHints && replacingExercise && replacingInjuries.length > 0
              ? {
                  exercise: replacingExercise,
                  areas: replacingInjuries.map((injury) => injury.area),
                  avoidIds,
                  label: `your ${replacingInjuries
                    .map((injury) => injuryAreaLabel(injury.area, injury.side).toLowerCase())
                    .join(" and ")}`,
                }
              : null
          }
          onPick={([exerciseId]) => {
            if (exerciseId) void handleReplaceExercise(replacingId, exerciseId);
          }}
          onClose={() => setReplacingId(null)}
        />
      )}

      {supersetFromId &&
        (() => {
          const memberIds = supersetMemberIds(mainItems, supersetFromId);
          const editing = memberIds.length > 1;
          return (
            <SupersetPickerCard
              exercises={mainItems.map((se) => ({
                id: se.id,
                name: (() => {
                  const exercise = exerciseById.get(se.exerciseId);
                  return exercise ? exerciseDisplayName(exercise) : "Exercise";
                })(),
              }))}
              initialSelectedIds={memberIds}
              editing={editing}
              onSave={(ids) => void handleFormSuperset(ids, editing ? memberIds : [])}
              onClose={() => setSupersetFromId(null)}
            />
          );
        })()}

      {reordering && (
        <ReorderExercisesSheet
          items={reorderGroupOf(reordering.itemId).map((se) => {
            const exercise = exerciseById.get(se.exerciseId);
            return {
              id: se.id,
              name: exercise ? exerciseDisplayName(exercise) : "Exercise",
              supersetLabel: supersetLabelById.get(se.id) ?? null,
            };
          })}
          initialDrag={reordering.start ? { ...reordering.start, id: reordering.itemId } : null}
          onReorder={(orderedIds) => void handleReorder(reordering.itemId, orderedIds)}
          onClose={() => setReordering(null)}
        />
      )}

      {reportingInjury && (
        <ReportInjuryCard userId={userId} onClose={() => setReportingInjury(false)} />
      )}

      {partnerPickerOpen && session && (
        <PartnerPickerCard
          current={partnerName}
          recentNames={recentPartnerNames(allPartnerSets ?? [])}
          onPick={(name) => {
            void setSessionPartner(session, name);
          }}
          onRemove={() => {
            void setSessionPartner(session, null);
            setLifter("me");
          }}
          onClose={() => setPartnerPickerOpen(false)}
        />
      )}

      {(viewingPartner || !(focusMode && focusedItem)) && timerBar(true)}
      {crewOpen && coop.view && (
        <CoopCrewSheet
          view={coop.view}
          me={coopState}
          units={settings.units}
          liftKey={coopState?.current ?? null}
          liftName={coopState?.lifts.find((lift) => lift.key === coopState.current)?.name ?? null}
          onCheer={(to, emoji) => void coop.cheer(to, emoji)}
          onLeave={() => void coop.leave()}
          onClose={() => setCrewOpen(false)}
        />
      )}
      {liveMode === "full" && pathname === `/workout/${id}` && liveItem && (
        <LiveCardioScreen
          userId={userId}
          title={session.name ?? "Cardio"}
          exerciseName={liveExercise ? exerciseDisplayName(liveExercise) : "Cardio"}
          tracksDistance={
            liveExercise?.trackingType === "distance" ||
            liveExercise?.trackingType === "distance_time"
          }
          onEnd={handleFinalize}
          onDiscard={() => void handleCancel()}
        />
      )}
      {coop.event && (
        <CoopEventToast
          event={coop.event}
          units={settings.units}
          onBump={(to) => void coop.cheer(to, "👊")}
          onDone={coop.dismissEvent}
        />
      )}
    </main>
  );
}
