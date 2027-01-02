"use client";

import { CallMark } from "@/components/dpr/call-mark";
import { type ExerciseAction, ExerciseActionsMenu } from "@/components/exercise-actions-menu";
import { ExerciseDetail } from "@/components/exercises/exercise-detail";
import {
  Check,
  Diff,
  File,
  Hourglass,
  Pin,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
} from "@/components/icons/solar";
import { type ExerciseInjury, InjuryHint, InjuryIcon } from "@/components/injuries/injury-hint";
import { SupersetBadge } from "@/components/supersets/superset-badge";
import { UndoBar, useUndoable } from "@/components/undo-bar";
import { type LongPressStart, useLongPress } from "@/components/workout/use-long-press";
import { WindowPrCapsule } from "@/components/workout/window-pr-capsule";
import { mutate } from "@/lib/db/mutate";
import {
  type ExerciseRow,
  type RoutineExerciseRow,
  type SessionExerciseRow,
  type SetRow as SetRowEntity,
  type SettingsRow,
  db,
} from "@/lib/db/schema";
import {
  type DprCallInfo,
  dprBadge,
  dprCalibrationLine,
  dprCalibrationOrdinal,
  dprRepsFallback,
  dprRepsPlaceholder,
  dprTargetLine,
  dprVolumeLine,
  dprWeightPlaceholder,
  dprWhyLine,
  formatRepRange,
} from "@/lib/dpr/calls";
import {
  type RuleCallInfo,
  ruleBadge,
  ruleRepsPlaceholder,
  ruleWeightPlaceholder,
  ruleWhyLine,
} from "@/lib/progression/calls";
import { NO_PREVIOUS_SETS, loadPreviousSets } from "@/lib/sessions/previous-set-lookup";
import {
  SetValueError,
  completeSet,
  deleteSet,
  editSet,
  restoreSet,
  updateSetCalibration,
  updateSetKind,
} from "@/lib/sessions/set-actions";
import { type SetKind, setNumberLabels } from "@/lib/sessions/set-kinds";
import { loadEarlierStickyNotes } from "@/lib/sessions/sticky-note";
import {
  showsInjuryHints,
  showsRpe,
  showsSetTypes,
  showsStrengthHints,
  showsTempo,
} from "@/lib/settings/features";
import { STRENGTH_TIER_LABELS } from "@/lib/strength-standards/labels";
import { strengthProfileFromSettings } from "@/lib/strength-standards/profile";
import { getDeviceId } from "@/lib/sync/engine";
import { useLogGuard } from "@/lib/workout/log-guard";
import {
  type PrCandidate,
  type PreviousSet,
  type PreviousSetsByKind,
  STRENGTH_STANDARD_TIERS,
  type StarterSets,
  WARMUP_RAMP_SET_COUNT,
  type WindowPr,
  dprSuggestionFrom,
  exerciseDisplayName,
  formatTempo,
  isVisiblePrKind,
  isWarmupExercise,
  nearestLoadableWeight,
  normalizeDecimalInput,
  parseTempo,
  plannedSetRowCount,
  prefillWeightForSet,
  remainingPlannedSetCount,
  resolveCurrentRows,
  resolveStickyNote,
  setKindOrdinals,
  standardLiftForSlug,
  suggestedWeightsByTier,
  warmupRamp,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { RestDialog, StickyNoteDialog, TempoDialog, formatRest } from "./exercise-settings-dialogs";
import { SessionSetTable } from "./session-set-table";
import {
  type SessionSetDraftValues,
  type SetDraftProblem,
  carriableWeight,
  lastTimeLine,
  parseSetDraftNumber,
  parseSetDraftRpe,
  sessionSetTableSizes,
  setDraftProblem,
  unloggedSetDraft,
} from "./session-set-ui";

interface Props {
  sessionId: string;
  userId: string;
  item: SessionExerciseRow;
  exercise: ExerciseRow | undefined;
  target: RoutineExerciseRow | undefined;
  settings: SettingsRow;
  /** DPR's call when this is a focused lift and DPR is on (issue #212); else null. */
  dpr?: DprCallInfo | null;
  /**
   * Mesocycle mode (issue #250): this week's working sets, the routine's
   * scaled by DPR's weekly set plan. It replaces the routine's count, and
   * last time's too, so a drop or a deload week really plans fewer sets.
   */
  volumeSets?: number | null;
  /** The routine's custom progression rule's call (issue #255); never alongside `dpr`. */
  rule?: RuleCallInfo | null;
  /** Starter sets for a lift never done before (issue #992): what the target leaves out. */
  starter?: StarterSets | null;
  large?: boolean;
  /** "A1"-style place in a superset (issue #228), or null. */
  supersetLabel?: string | null;
  /**
   * Called after a set is logged, with this exercise's rest and how many of
   * its planned sets are still unlogged (issue #231: zero on the final set
   * of the workout means there's nothing to rest for).
   */
  onSetLogged: (restSeconds: number, remainingPlannedSets: number) => void;
  /** The working set timer's time for the set being logged (issue #634); absent when it's off. */
  workSeconds?: () => number | null;
  /**
   * Tempo cues (issue #846), when they're on: whether this exercise's are
   * muted for this workout, the speaker button's toggle, and where to report
   * the next set's reps box, which the cues run for (issue #867).
   */
  tempoCues?: {
    muted: boolean;
    onToggle: () => void;
    onNextSetReps: (sessionExerciseId: string, reps: number | null) => void;
  } | null;
  /** A tempo was set from the ⋯ menu: this lift's next set gets the cues (issue #886). */
  onTempoSet?: () => void;
  /**
   * The ⋯ menu's items after this section's own (note, sticky note, warm-ups,
   * rest): Replace, superset options, Preferences and Remove (#269, #271).
   */
  actions: readonly ExerciseAction[];
  /**
   * Press and hold the exercise name to rearrange the workout (issue #658);
   * the finger is still down when it's called.
   */
  onNameLongPress?: (start: LongPressStart) => void;
  /** An open injury this exercise works (issue #627): its icon, and today's suggestion. */
  injury?: ExerciseInjury | null;
  /** Opens Replace exercise filtered to spare the injured area; absent once sets are logged. */
  onInjurySwap?: () => void;
  /** Co-op friends' sets on this lift (issue #976), under the "Last" line. */
  coopLines?: ReactNode;
}

/** Rest choices in the ⋯ menu's Update Rest Timers; 0 turns it off. */

export function SessionExerciseSection({
  sessionId,
  userId,
  item,
  exercise,
  target,
  settings,
  dpr = null,
  volumeSets = null,
  rule = null,
  starter = null,
  large = false,
  supersetLabel = null,
  onSetLogged,
  workSeconds,
  tempoCues = null,
  onTempoSet,
  actions,
  onNameLongPress,
  injury = null,
  onInjurySwap,
  coopLines = null,
}: Props) {
  const nameLongPress = useLongPress(onNameLongPress);
  const sizes = sessionSetTableSizes(large);
  const fieldId = useId();
  const rawSets = useLiveQuery(
    () => db.sets.where("sessionExerciseId").equals(item.id).toArray(),
    [item.id],
  );
  const [previousSets, setPreviousSets] = useState<PreviousSetsByKind>(NO_PREVIOUS_SETS);
  const [prsBySetId, setPrsBySetId] = useState<Map<string, PrCandidate[]>>(new Map());
  // 30/60/90 day PRs logged this workout (issue #1038), and the latest one for the capsule.
  const [windowPrsBySetId, setWindowPrsBySetId] = useState<Map<string, WindowPr>>(new Map());
  // Keyed by the set that earned it: the capsule goes with that set (delete, unlog, edit).
  const [latestWindowPr, setLatestWindowPr] = useState<{ setId: string; pr: WindowPr } | null>(
    null,
  );
  function noteWindowPr(setId: string, prs: PrCandidate[], windowPr: WindowPr | null) {
    if (windowPr) {
      setWindowPrsBySetId((map) => new Map(map).set(setId, windowPr));
      setLatestWindowPr({ setId, pr: windowPr });
    } else if (prs.some((pr) => isVisiblePrKind(pr.kind))) {
      setLatestWindowPr(null);
    }
  }
  // The set this section just logged ripples once (set-row.tsx); cleared soon
  // after so the row doesn't ripple again when it remounts (focus view).
  const [justLoggedId, setJustLoggedId] = useState<string | null>(null);
  useEffect(() => {
    if (!justLoggedId) return;
    const timer = window.setTimeout(() => setJustLoggedId(null), 1000);
    return () => window.clearTimeout(timer);
  }, [justLoggedId]);
  const [notes, setNotes] = useState(item.notes ?? "");
  // Both views collapse an empty note to "+ Add note" (issue #322); a note
  // that's already there shows without an extra tap.
  const [notesOpen, setNotesOpen] = useState(Boolean(item.notes));
  const notesInputRef = useRef<HTMLInputElement>(null);
  const [focusNotes, setFocusNotes] = useState(false);
  const [draftOverrides, setDraftOverrides] = useState<Map<number, SessionSetDraftValues>>(
    new Map(),
  );
  const [stickyEditing, setStickyEditing] = useState(false);
  const [restEditing, setRestEditing] = useState(false);
  const [tempoEditing, setTempoEditing] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  // The tombstone of the set just deleted, while its Undo is offered (issue #318).
  const undoableDelete = useUndoable<SetRowEntity>();
  const [rowProblem, setRowProblem] = useState<(SetDraftProblem & { index: number }) | null>(null);
  // A barbell or machine lift can't be logged without a weight (issue #985).
  const requiresWeight = exercise?.trackingType === "weight_reps";
  // Planned rows swiped away (issue #350), by set index, and sets added
  // past the plan with "+ Add Set". Both are saved on the workout's exercise
  // so a reload keeps them (issue #803).
  const skippedIndices = useMemo<ReadonlySet<number>>(
    () => new Set(item.skippedSetIndices ?? []),
    [item.skippedSetIndices],
  );
  const addedSets = item.addedSets ?? 0;
  const closeSticky = useCallback(() => setStickyEditing(false), []);
  const closeRest = useCallback(() => setRestEditing(false), []);
  const closeTempo = useCallback(() => setTempoEditing(false), []);

  // Issue #271: the newest sticky note from an earlier workout shows here
  // until this workout sets or clears its own.
  const earlierStickyNotes = useLiveQuery(
    () => loadEarlierStickyNotes(item.exerciseId, sessionId),
    [item.exerciseId, sessionId],
  );
  const stickyNote = resolveStickyNote(item.stickyNote, earlierStickyNotes ?? []);

  useEffect(() => {
    if (!focusNotes || !notesOpen) return;
    notesInputRef.current?.focus();
    setFocusNotes(false);
  }, [focusNotes, notesOpen]);

  useEffect(() => {
    let cancelled = false;
    void loadPreviousSets(item.exerciseId, sessionId).then((previous) => {
      if (!cancelled) setPreviousSets(previous);
    });
    return () => {
      cancelled = true;
    };
  }, [item.exerciseId, sessionId]);

  // Issue #906: log what PRP suggested when the rows were prefilled, once,
  // before anything is logged. Never replaced: it's measured against what
  // was lifted, and the call itself stays derived from set history.
  const suggestionLogged = useRef(false);
  useEffect(() => {
    if (!dpr || suggestionLogged.current || item.dprSuggestion != null) return;
    if (rawSets === undefined || rawSets.length > 0) return;
    const suggestion = dprSuggestionFrom(dpr, settings.dprAggressiveness);
    if (suggestion.weight === null) return;
    suggestionLogged.current = true;
    void db.sessionExercises.get(item.id).then((current) => {
      if (current && current.dprSuggestion == null) void saveItem({ dprSuggestion: suggestion });
    });
  }, [dpr, item.dprSuggestion, item.id, rawSets, settings.dprAggressiveness]);

  const sets = useMemo(() => {
    return resolveCurrentRows(rawSets ?? [])
      .filter((set) => !set.deletedAt)
      .sort((a, b) => a.setIndex - b.setIndex);
  }, [rawSets]);

  // Warm-up sets added from the ⋯ menu (issue #271) are planned at the
  // front. They ride on top of the working sets, as does a row switched to
  // a warm-up from its set-type menu: a 3×10 still plans three working sets.
  const warmupCount = item.warmupSets ?? 0;
  // The tempo this workout started with (issue #845), or one set from the ⋯
  // menu, behind its Advanced switch. Warm-up exercises take none.
  const takesTempo = showsTempo(settings) && !(exercise && isWarmupExercise(exercise));
  const tempo = takesTempo ? parseTempo(item.tempo) : null;
  // A custom rule's rep scheme can change set counts (GZCLP's 5×3 → 6×2 →
  // 10×1), so its sets win over last time's.
  const workingTarget =
    (rule?.decision.targetSets ??
      volumeSets ??
      Math.max(target?.targetSets ?? starter?.sets ?? 0, previousSets.working.length, 1)) +
    addedSets;

  const loggedByIndex = useMemo(() => new Map(sets.map((set) => [set.setIndex, set])), [sets]);
  const loggedIndices = useMemo(() => new Set(loggedByIndex.keys()), [loggedByIndex]);
  const restSeconds =
    item.restSeconds ?? target?.targetRestSeconds ?? (Number(settings.defaultRestSeconds) || 90);

  // A never-done lift's rep range (issue #992), unless the routine
  // says: PRP's own range when it runs the lift.
  const starterReps =
    starter?.reps && target?.targetRepsLow == null && target?.targetRepsHigh == null
      ? (dpr?.repRange ?? starter.reps)
      : null;

  const targetRepsText = starterReps
    ? formatRepRange(starterReps.low, starterReps.high)
    : target?.targetRepsLow != null && target.targetRepsHigh != null
      ? formatRepRange(target.targetRepsLow, target.targetRepsHigh)
      : (target?.targetRepsLow ?? target?.targetRepsHigh ?? null);
  // The routine's target weight is the starting point for an exercise with
  // no history yet (the weekly auto-increment it once drove is replaced by
  // DPR, issue #217).
  const targetWeight = target?.targetWeight == null ? null : Number(target.targetWeight);

  // Strength-standard weight suggestions (#94): only for the four lifts
  // packages/core has published standards for, and only once sex + bodyweight
  // are on the profile (age is optional — see strengthProfileFromSettings).
  const standardLift = useMemo(() => standardLiftForSlug(exercise?.slug), [exercise?.slug]);
  // Simple mode drops the RPE column unless PRP needs it (issue #464).
  const showRpe = showsRpe(settings);
  const showSetTypes = showsSetTypes(settings);
  const showStrengthHints = showsStrengthHints(settings);
  const strengthProfile = useMemo(() => strengthProfileFromSettings(settings), [settings]);

  function defaultDraft(index: number): SessionSetDraftValues {
    return {
      weight: "",
      reps: "",
      rpe: "",
      kind: index < warmupCount ? "warmup" : "working",
    };
  }

  function draftFor(index: number): SessionSetDraftValues {
    return draftOverrides.get(index) ?? defaultDraft(index);
  }

  // A row's kind: its logged set's, else the one picked for the row to log.
  function kindAt(index: number): string {
    return loggedByIndex.get(index)?.kind ?? draftFor(index).kind;
  }

  // Preloaded sets (issue #121): every not-yet-logged set the routine or last
  // time's workout calls for gets its own row, ready to log one tap at a
  // time. `draftOverrides` holds only rows the lifter has actually edited;
  // everything else is computed fresh from the plan/history on every render,
  // so it stays current as `previousSets` loads in. Once the plan is logged
  // there's no extra row, just "+ Add Set".
  const lastLoggedIndex = sets.reduce((max, set) => Math.max(max, set.setIndex), -1);
  const plannedTotal = plannedSetRowCount(
    workingTarget,
    Math.max(warmupCount, lastLoggedIndex + 1),
    kindAt,
  );
  const allIndices = Array.from({ length: plannedTotal }, (_, index) => index);
  const plannedIndices = allIndices.filter((index) => !loggedIndices.has(index));
  const visiblePlannedIndices = plannedIndices.filter((index) => !skippedIndices.has(index));

  // "Last time" for a row is last time's set of the same kind at the same
  // position among its kind: working set 1 against working set 1, however
  // many warm-ups either workout put in front.
  const ordinals = setKindOrdinals(allIndices.map(kindAt));
  function previousFor(index: number): PreviousSet | undefined {
    const ordinal = ordinals[index];
    if (ordinal === undefined) return undefined;
    return kindAt(index) === "warmup"
      ? previousSets.warmups[ordinal]
      : previousSets.working[ordinal];
  }

  // The calibration set PRP asks for (issue #912) is the plan's top working
  // set, until one is logged today; the set menu can mark or unmark any row.
  const calibrationLogged = sets.some((set) => set.calibration === true);
  const calibrationOrdinal = calibrationLogged ? null : dprCalibrationOrdinal(dpr, workingTarget);
  function isCalibrationRow(index: number): boolean {
    const kind = kindAt(index);
    if (kind === "warmup") return false;
    const marked = draftOverrides.get(index)?.calibration;
    if (marked !== undefined) return marked;
    return (
      kind === "working" && calibrationOrdinal !== null && ordinals[index] === calibrationOrdinal
    );
  }
  // The load and reps PRP asks for on the row, when it's the requested calibration set.
  function calibrationTargetFor(index: number) {
    if (!dpr?.calibration || !isCalibrationRow(index)) return null;
    if (ruleWeightPlaceholder(rule, draftFor(index).kind) !== null) return null;
    return dpr.calibration;
  }

  const nextIndex = visiblePlannedIndices[0] ?? lastLoggedIndex + 1;
  // Last time's working set to beat next (warm-ups aside).
  const previous =
    (kindAt(nextIndex) === "warmup" ? undefined : previousFor(nextIndex)) ??
    previousSets.working[0];
  const lastSet = loggedByIndex.get(lastLoggedIndex);

  // Suggested weight/reps for a not-yet-logged row (issue #159): last time's
  // numbers at this position, or the routine's target, same source as before
  // — but now shown only as a background suggestion (the input's placeholder,
  // matching the warm-up logger) rather than typed into the field. Logging
  // with the field left blank falls back to this suggestion, same as a
  // warm-up set left blank falls back to its target. For a DPR-focused lift
  // (issue #212), DPR's weight and rep target (issue #448) replace both on
  // working sets, still just a placeholder.
  function remainingAfterLogging(index: number): number {
    return remainingPlannedSetCount(
      plannedTotal,
      0,
      new Set([...loggedIndices, ...skippedIndices, index]),
    );
  }

  // The ramp aims at the first working set's suggested weight. For a DPR
  // lift the working sets themselves build up to DPR's weight (issue #385),
  // so that's the lightest of them.
  const firstWorkingWeight = parseSetDraftNumber(
    ruleWeightPlaceholder(rule, "working") ??
      dprWeightPlaceholder(dpr, "working", { ordinal: 0, count: workingTarget }) ??
      prefillWeightForSet(0, previousSets.working[0], targetWeight),
  );
  const ramp = warmupRamp(
    firstWorkingWeight,
    Number(settings.defaultBarWeight) || 0,
    dpr && typeof dpr.increment !== "number" ? dpr.increment : settings.units === "kg" ? 2.5 : 5,
  );

  // A warm-up row suggests its step of the ramp, or past the ramp's end,
  // last time's warm-up at the same spot.
  function suggestedWeightFor(index: number): string {
    const ordinal = ordinals[index] ?? 0;
    if (kindAt(index) === "warmup") {
      const weight = ramp[ordinal]?.weight ?? previousFor(index)?.weight;
      return weight == null ? "" : String(weight);
    }
    const calibration = calibrationTargetFor(index);
    if (calibration) return String(calibration.weight);
    return (
      ruleWeightPlaceholder(rule, draftFor(index).kind) ??
      dprWeightPlaceholder(dpr, draftFor(index).kind, { ordinal, count: workingTarget }) ??
      prefillWeightForSet(ordinal, previousFor(index), targetWeight, earlierWeightFor(index))
    );
  }
  // The weight of the working row before this one (issue #803): its logged
  // set's, else what's typed in it, else its own suggestion, so a weight
  // logged or typed today carries down rows with no history of their own.
  function earlierWeightFor(index: number): string {
    for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
      if (kindAt(earlier) === "warmup") continue;
      const logged = loggedByIndex.get(earlier);
      if (logged) return logged.weight == null ? "" : String(Number(logged.weight));
      if (skippedIndices.has(earlier)) continue;
      return carriableWeight(draftFor(earlier).weight) || suggestedWeightFor(earlier);
    }
    return "";
  }
  // PRP's own suggestion, not a custom rule's or last time's: the box gets
  // the call's dashed outline until something is typed in it (issue #712).
  function dprSuggestsWeight(index: number, draft: SessionSetDraftValues): boolean {
    if (draft.weight !== "" || kindAt(index) === "warmup") return false;
    if (ruleWeightPlaceholder(rule, draft.kind) !== null) return false;
    if (calibrationTargetFor(index)) return true;
    const ordinal = ordinals[index] ?? 0;
    return dprWeightPlaceholder(dpr, draft.kind, { ordinal, count: workingTarget }) !== null;
  }
  function dprSuggestsReps(index: number, draft: SessionSetDraftValues): boolean {
    if (draft.reps !== "" || kindAt(index) === "warmup") return false;
    if (ruleRepsPlaceholder(rule, draft.kind) !== null) return false;
    if (calibrationTargetFor(index)) return true;
    return dprRepsPlaceholder(dpr, draft.kind) !== null;
  }
  function inputClassFor(dprSuggested: boolean): string {
    return dpr && dprSuggested
      ? `${sizes.input} border-dashed ${dprBadge(dpr.decision.call).borderClassName}`
      : `${sizes.input} ${sizes.inputBorder}`;
  }
  function suggestedRepsFor(index: number): string {
    if (kindAt(index) === "warmup") {
      return String(ramp[ordinals[index] ?? 0]?.reps ?? previousFor(index)?.reps ?? "");
    }
    const calibration = calibrationTargetFor(index);
    if (calibration) return formatRepRange(calibration.repsLow, calibration.repsHigh);
    const dprReps =
      ruleRepsPlaceholder(rule, draftFor(index).kind) ??
      dprRepsPlaceholder(dpr, draftFor(index).kind);
    if (dprReps !== null) return dprReps;
    const priorAtIndex = previousFor(index);
    if (priorAtIndex?.reps != null) return String(priorAtIndex.reps);
    if (starterReps) return formatRepRange(starterReps.low, starterReps.high);
    return target?.targetRepsLow?.toString() ?? "";
  }

  // The reps a row logs with its box left blank: what the box suggests, or
  // for a PRP or starter range ("8–12") the top of it (issues #941, #992).
  function fallbackRepsFor(index: number): number | null {
    if (kindAt(index) !== "warmup" && ruleRepsPlaceholder(rule, draftFor(index).kind) === null) {
      const calibration = calibrationTargetFor(index);
      if (calibration) return calibration.repsHigh;
      const dprReps = dprRepsFallback(dpr, draftFor(index).kind);
      if (dprReps !== null) return dprReps;
      if (starterReps && previousFor(index)?.reps == null) return starterReps.high;
    }
    return parseSetDraftNumber(suggestedRepsFor(index));
  }

  function updateDraft(index: number, patch: Partial<SessionSetDraftValues>) {
    if (rowProblem?.index === index) setRowProblem(null);
    setDraftOverrides((current) => {
      const next = new Map(current);
      next.set(index, { ...(current.get(index) ?? defaultDraft(index)), ...patch });
      return next;
    });
  }

  const nextDraft = draftFor(nextIndex);

  // What the next set would log, typed or suggested: tempo cues run
  // for that many reps (issue #867).
  const nextSetRepsValue = parseSetDraftNumber(nextDraft.reps) ?? fallbackRepsFor(nextIndex);
  const nextSetReps =
    tempo && nextSetRepsValue !== null && nextSetRepsValue >= 1
      ? Math.floor(nextSetRepsValue)
      : null;
  const reportNextSetReps = tempoCues?.onNextSetReps;
  useEffect(() => {
    reportNextSetReps?.(item.id, nextSetReps);
  }, [reportNextSetReps, item.id, nextSetReps]);

  // Warm-ups show "W" and working sets are numbered from 1 after them (issue
  // #220), across logged rows followed by the planned rows still to log.
  const rowLabels = setNumberLabels([
    ...sets.map((set) => set.kind),
    ...visiblePlannedIndices.map((index) => draftFor(index).kind),
  ]);
  const nextLabel =
    rowLabels[sets.length] ??
    setNumberLabels([...sets.map((set) => set.kind), nextDraft.kind]).at(-1) ??
    "1";
  const suggestionReps =
    parseSetDraftNumber(nextDraft.reps) ??
    previous?.reps ??
    target?.targetRepsLow ??
    starterReps?.low ??
    5;
  const barWeight = Number(settings.defaultBarWeight) || 0;
  const plates = useMemo(
    () => settings.availablePlates.map(Number).filter((plate) => plate > 0),
    [settings.availablePlates],
  );
  // The standard lifts are all barbell lifts, so each tier's weight is
  // rounded to one the bar and plates can make (issue #320).
  const suggestedWeights = useMemo(() => {
    if (!showStrengthHints || !standardLift || !strengthProfile) return null;
    const raw = suggestedWeightsByTier(standardLift, strengthProfile, suggestionReps);
    const loadable = { ...raw };
    for (const tier of STRENGTH_STANDARD_TIERS) {
      loadable[tier] = nearestLoadableWeight(raw[tier], barWeight, plates);
    }
    return loadable;
  }, [showStrengthHints, standardLift, strengthProfile, suggestionReps, barWeight, plates]);
  // With history for the lift (last time's sets, or a set already logged
  // today) the tiers are noise, so they wait behind "Suggest weight".
  const hasHistory =
    previousSets.working.length > 0 || previousSets.warmups.length > 0 || sets.length > 0;

  const logGuard = useLogGuard(sets);

  function logRow(index: number) {
    // Checked before the log guard, so a refused row never holds it (#985).
    const problem = rowProblemFor(index);
    if (problem) {
      setRowProblem({ index, ...problem });
      return Promise.resolve();
    }
    setRowProblem(null);
    return logGuard.run(() => saveRow(index)).catch(showSetValueError(index));
  }

  function resolvedRowValues(index: number) {
    const draft = draftFor(index);
    return {
      weight: parseSetDraftNumber(draft.weight) ?? parseSetDraftNumber(suggestedWeightFor(index)),
      reps: parseSetDraftNumber(draft.reps) ?? fallbackRepsFor(index),
    };
  }

  function rowProblemFor(index: number): SetDraftProblem | null {
    return setDraftProblem(draftFor(index), resolvedRowValues(index), {
      requiresWeight: requiresWeight && kindAt(index) !== "warmup",
    });
  }

  // A set value that can't be logged shows under the table, by its box
  // (issue #985), never as a browser alert.
  function showSetValueError(index: number) {
    return (error: unknown) => {
      if (!(error instanceof SetValueError)) throw error;
      setRowProblem({ index, field: "weight", message: error.message });
    };
  }

  async function saveRow(index: number) {
    const draft = draftFor(index);
    const { weight, reps } = resolvedRowValues(index);
    const { set, prs, windowPr } = await completeSet({
      userId,
      sessionExerciseId: item.id,
      exerciseId: item.exerciseId,
      setIndex: index,
      kind: draft.kind,
      weight,
      reps,
      rpe: parseSetDraftRpe(draft.rpe),
      workSeconds: workSeconds?.() ?? null,
      calibration: isCalibrationRow(index),
    });
    dropUndoFor(index);
    setJustLoggedId(set.id);
    if (prs.some((pr) => isVisiblePrKind(pr.kind))) {
      setPrsBySetId((map) => new Map(map).set(set.id, prs));
    }
    noteWindowPr(set.id, prs, windowPr);
    setDraftOverrides((current) => {
      if (!current.has(index)) return current;
      const next = new Map(current);
      next.delete(index);
      return next;
    });
    onSetLogged(restSeconds, remainingAfterLogging(index));
  }

  function repeatLast() {
    return logGuard.run(saveRepeat).catch(showSetValueError(nextIndex));
  }

  async function saveRepeat() {
    if (!lastSet) return;
    const { set, prs, windowPr } = await completeSet({
      userId,
      sessionExerciseId: item.id,
      exerciseId: item.exerciseId,
      setIndex: nextIndex,
      kind: lastSet.kind,
      weight: lastSet.weight == null ? null : Number(lastSet.weight),
      reps: lastSet.reps,
      rpe: lastSet.rpe == null ? null : Number(lastSet.rpe),
      workSeconds: workSeconds?.() ?? null,
    });
    dropUndoFor(nextIndex);
    setJustLoggedId(set.id);
    if (prs.some((pr) => isVisiblePrKind(pr.kind))) {
      setPrsBySetId((map) => new Map(map).set(set.id, prs));
    }
    noteWindowPr(set.id, prs, windowPr);
    onSetLogged(restSeconds, remainingAfterLogging(nextIndex));
  }

  // Once a row is logged again, undoing its delete or unlog would bring back
  // a second set in the same row, so that Undo goes.
  function dropUndoFor(index: number) {
    if (undoableDelete.value?.setIndex === index) undoableDelete.take();
  }

  async function handleEdit(
    original: SetRowEntity,
    patch: { weight: number | null; reps: number | null; rpe: number | null },
  ) {
    await editSet({ original, ...patch, kind: original.kind });
  }

  async function handleChangeKind(original: SetRowEntity, kind: SetKind) {
    await updateSetKind(original, kind);
  }

  // Marking a set as a calibration set is a PRP knob, behind set types (issue #912).
  const canMarkCalibration = dpr !== null && showSetTypes;

  // A deleted warm-up stays deleted (issue #438): its row is skipped on the
  // workout's exercise, so it isn't planned again as a fresh warm-up row,
  // here or on another device. A deleted working set's row comes back.
  async function handleDelete(original: SetRowEntity) {
    const tombstone = await deleteSet(original);
    if (original.kind === "warmup") {
      await savePlan((row) => ({
        skippedSetIndices: [...new Set([...(row.skippedSetIndices ?? []), original.setIndex])],
      }));
    }
    undoableDelete.offer("Set deleted", tombstone);
  }

  // Tapping a logged set's ✓ unlogs it (issue #645): the same tombstone as a
  // delete, but its row comes back as a planned row holding what was logged.
  async function handleUnlog(original: SetRowEntity) {
    // Drafted first, so the row never shows empty placeholders in between.
    setDraftOverrides((current) =>
      new Map(current).set(original.setIndex, unloggedSetDraft(original)),
    );
    if (justLoggedId === original.id) setJustLoggedId(null);
    const tombstone = await deleteSet(original);
    await unskipIndex(original.setIndex);
    undoableDelete.offer("Set unlogged", tombstone);
  }

  async function unskipIndex(index: number) {
    const row = (await db.sessionExercises.get(item.id)) ?? item;
    if (!row.skippedSetIndices?.includes(index)) return;
    await saveItem({ skippedSetIndices: row.skippedSetIndices.filter((i) => i !== index) });
  }

  async function handleUndoDelete() {
    const tombstone = undoableDelete.take();
    if (!tombstone) return;
    const restored = await restoreSet(tombstone);
    await unskipIndex(tombstone.setIndex);
    setDraftOverrides((current) => {
      if (!current.has(tombstone.setIndex)) return current;
      const next = new Map(current);
      next.delete(tombstone.setIndex);
      return next;
    });
    // The restored row has a new id; keep the PR badge of the set it brings back.
    const prs = tombstone.supersedesId ? prsBySetId.get(tombstone.supersedesId) : undefined;
    if (prs) setPrsBySetId((map) => new Map(map).set(restored.id, prs));
    const windowPr = tombstone.supersedesId
      ? windowPrsBySetId.get(tombstone.supersedesId)
      : undefined;
    if (windowPr) setWindowPrsBySetId((map) => new Map(map).set(restored.id, windowPr));
    if (windowPr && latestWindowPr?.setId === tombstone.supersedesId) {
      setLatestWindowPr({ setId: restored.id, pr: windowPr });
    }
  }

  // The plan edits read the row fresh, so two quick taps both count.
  async function savePlan(
    patch: (row: SessionExerciseRow) => Pick<SessionExerciseRow, "addedSets" | "skippedSetIndices">,
  ) {
    const row = (await db.sessionExercises.get(item.id)) ?? item;
    await saveItem(patch(row));
  }

  function skipPlannedRow(index: number) {
    void savePlan((row) => ({
      skippedSetIndices: [...new Set([...(row.skippedSetIndices ?? []), index])],
    }));
    setDraftOverrides((current) => {
      if (!current.has(index)) return current;
      const next = new Map(current);
      next.delete(index);
      return next;
    });
  }

  // "+ Add Set" brings back the first working row swiped away, if any,
  // else plans one more working set past the program's. A skipped warm-up
  // (a deleted one, issue #438) isn't what it adds.
  function addSet() {
    void savePlan((row) => {
      const skipped = row.skippedSetIndices ?? [];
      const working = skipped.filter((index) => kindAt(index) !== "warmup");
      if (working.length === 0) return { addedSets: (row.addedSets ?? 0) + 1 };
      const first = Math.min(...working);
      return { skippedSetIndices: skipped.filter((index) => index !== first) };
    });
  }

  async function saveItem(patch: Partial<SessionExerciseRow>) {
    const deviceId = await getDeviceId();
    const current = (await db.sessionExercises.get(item.id)) ?? item;
    await mutate("sessionExercises", {
      ...current,
      ...patch,
      updatedAt: new Date(),
      deviceId,
    });
  }

  async function handleNotesBlur() {
    if (!notes.trim()) setNotesOpen(false);
    await saveItem({ notes: notes.trim() || null });
  }

  async function saveStickyNote(value: string) {
    // "" rather than null, so a cleared note stops earlier ones showing.
    await saveItem({ stickyNote: value.trim() });
    setStickyEditing(false);
  }

  async function saveRest(seconds: number) {
    await saveItem({ restSeconds: Math.max(0, Math.round(seconds)) });
    setRestEditing(false);
  }

  async function toggleWarmups() {
    setDraftOverrides(new Map());
    await saveItem({
      warmupSets: warmupCount > 0 ? null : WARMUP_RAMP_SET_COUNT,
      skippedSetIndices: null,
    });
  }

  // This section's own ⋯ entries (issue #271) come first, in the order the
  // menu shows them; warm-ups can only be planned before anything is logged.
  const ownActions: ExerciseAction[] = [
    {
      label: notes.trim() ? "Edit Note" : "Add Note",
      icon: File,
      onSelect: () => {
        setNotesOpen(true);
        setFocusNotes(true);
      },
    },
    {
      label: stickyNote ? "Edit Sticky Note" : "Add Sticky Note",
      icon: Pin,
      onSelect: () => {
        setStickyEditing(true);
      },
    },
    ...(sets.length === 0
      ? [
          {
            label: warmupCount > 0 ? "Remove Warm-up Sets" : "Add Warm-up Sets",
            icon: Diff,
            onSelect: () => void toggleWarmups(),
          },
        ]
      : []),
    {
      label: "Update Rest Timers",
      icon: Timer,
      onSelect: () => {
        setRestEditing(true);
      },
    },
    ...(takesTempo
      ? [
          {
            label: tempo ? "Edit Tempo" : "Set Tempo",
            icon: Hourglass,
            onSelect: () => setTempoEditing(true),
          },
        ]
      : []),
  ];

  function invalidField(index: number, field: SetDraftProblem["field"]): boolean {
    return rowProblem?.index === index && rowProblem.field === field;
  }
  function invalidClass(index: number, field: SetDraftProblem["field"]): string {
    return invalidField(index, field)
      ? " border-red-500 ring-1 ring-red-500 dark:border-red-400 dark:ring-red-400"
      : "";
  }
  function weightInputFor(index: number, draft: SessionSetDraftValues) {
    return (
      <input
        id={index === nextIndex ? `${fieldId}-weight` : undefined}
        type="text"
        inputMode="decimal"
        placeholder={suggestedWeightFor(index)}
        aria-describedby={dprSuggestsWeight(index, draft) ? `${fieldId}-prp-target` : undefined}
        value={draft.weight}
        onChange={(event) =>
          updateDraft(index, { weight: normalizeDecimalInput(event.target.value) })
        }
        aria-invalid={invalidField(index, "weight")}
        aria-errormessage={invalidField(index, "weight") ? `${fieldId}-set-error` : undefined}
        className={`${inputClassFor(dprSuggestsWeight(index, draft))}${invalidClass(index, "weight")}`}
      />
    );
  }
  function repsInputFor(index: number, draft: SessionSetDraftValues) {
    return (
      <input
        id={index === nextIndex ? `${fieldId}-reps` : undefined}
        type="number"
        inputMode="numeric"
        placeholder={suggestedRepsFor(index)}
        aria-describedby={dprSuggestsReps(index, draft) ? `${fieldId}-prp-target` : undefined}
        value={draft.reps}
        onChange={(event) => updateDraft(index, { reps: event.target.value })}
        // A range ("10–14") is wider than one number: a smaller placeholder
        // keeps it inside the box (issue #941). Typed reps stay full size.
        aria-invalid={invalidField(index, "reps")}
        aria-errormessage={invalidField(index, "reps") ? `${fieldId}-set-error` : undefined}
        className={`${inputClassFor(dprSuggestsReps(index, draft))}${
          suggestedRepsFor(index).includes("–")
            ? " placeholder:text-sm placeholder:tracking-tighter"
            : ""
        }${invalidClass(index, "reps")}`}
      />
    );
  }
  function rpeInputFor(index: number, draft: SessionSetDraftValues) {
    return (
      <input
        id={index === nextIndex ? `${fieldId}-rpe` : undefined}
        aria-labelledby={index === nextIndex ? `${fieldId}-rpe-label` : undefined}
        type="text"
        inputMode="decimal"
        placeholder={dpr && draft.kind === "working" ? "RPE" : "—"}
        value={draft.rpe}
        onChange={(event) => updateDraft(index, { rpe: normalizeDecimalInput(event.target.value) })}
        aria-invalid={invalidField(index, "rpe")}
        aria-errormessage={invalidField(index, "rpe") ? `${fieldId}-set-error` : undefined}
        className={`${
          // Soft-required on focused lifts: sessions without RPE don't count.
          dpr && draft.kind === "working"
            ? `${sizes.input} border-accent ring-1 ring-accent dark:border-accent`
            : `${sizes.input} ${sizes.inputBorder}`
        }${invalidClass(index, "rpe")}`}
      />
    );
  }
  // Announce the number the row shows ("W" for a warm-up), not its raw index.
  function setDescription(label: string) {
    return label === "W" ? "warm-up set" : `set ${label}`;
  }
  function logButtonFor(index: number, label: string) {
    return (
      <button
        type="button"
        onClick={() => void logRow(index)}
        aria-label={`Log ${setDescription(label)}`}
        className={index === nextIndex ? sizes.logButton : sizes.laterLogButton}
      >
        <Check className={sizes.rowIcon} strokeWidth={2.25} aria-hidden="true" />
      </button>
    );
  }
  const repeatButton = lastSet && (
    <button
      type="button"
      onClick={() => void repeatLast()}
      aria-label="Repeat last set"
      className={sizes.repeatButton}
    >
      <RotateCcw className={sizes.rowIcon} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );

  // No row waits past the program's last set; another set is one tap away,
  // labeled with the rest it starts once logged.
  const addSetButton = (
    <button
      type="button"
      onClick={addSet}
      className="min-h-11 self-start text-sm font-medium text-accent"
    >
      + Add Set{restSeconds > 0 ? ` (${formatRest(restSeconds)})` : ""}
    </button>
  );

  return (
    // `relative` is the containing block RpeInfoMenu centers its menu in (#412).
    <section
      className={`surface ${
        large
          ? "relative flex flex-col gap-4 rounded-3xl border p-4"
          : "relative flex flex-col gap-3 rounded-3xl border p-4"
      } ${
        // A lift PRP is calling gets its call's dashed outline (issue #712).
        dpr ? `border-dashed ${dprBadge(dpr.decision.call).borderClassName}` : "border-transparent"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className={`${sizes.title} flex min-w-0 items-center gap-2`}>
          {supersetLabel && <SupersetBadge label={supersetLabel} />}
          {exercise ? (
            <button
              type="button"
              {...nameLongPress}
              onClick={() => setDetailOpen(true)}
              className="min-w-0 text-left"
            >
              {exerciseDisplayName(exercise)}
            </button>
          ) : (
            <span className="min-w-0">Exercise</span>
          )}
          {injury && <InjuryIcon injury={injury} />}
          {dpr && (
            <span
              title={dprBadge(dpr.decision.call).label}
              className={`shrink-0 rounded-full border px-1.5 text-xs font-semibold ${dprBadge(dpr.decision.call).className}`}
            >
              {dpr.deloadWeek ? "Deload week" : <CallMark call={dpr.decision.call} inherit />}
            </span>
          )}
          {rule && (
            <span className="shrink-0 rounded-full border border-zinc-400 px-1.5 text-xs font-semibold text-zinc-600 dark:border-zinc-600 dark:text-zinc-400">
              {ruleBadge(rule)}
            </span>
          )}
        </h2>
        <ExerciseActionsMenu actions={[...ownActions, ...actions]} large={large} />
      </div>
      {lastTimeLine(previousSets.working) && (
        <p className={`${sizes.meta} -mt-4 tabular-nums`}>
          Last {lastTimeLine(previousSets.working)}
        </p>
      )}
      {coopLines && (
        <div className={`${sizes.meta} ${lastTimeLine(previousSets.working) ? "-mt-3" : "-mt-4"}`}>
          {coopLines}
        </div>
      )}

      {stickyNote && (
        <button
          type="button"
          onClick={() => {
            setStickyEditing(true);
          }}
          className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-left text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <Pin className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="allow-pwa-select min-w-0 whitespace-pre-wrap">{stickyNote}</span>
        </button>
      )}

      {/* Off, the injury is tracking only here: the icon stays, the suggestion goes (#731). */}
      {injury && showsInjuryHints(settings) && (
        <InjuryHint
          injury={injury}
          sessionId={sessionId}
          exerciseId={item.exerciseId}
          onSwap={onInjurySwap}
        />
      )}

      {item.restSeconds != null && (
        <p className={sizes.meta}>
          {item.restSeconds > 0
            ? `Rest ${formatRest(item.restSeconds)} this workout`
            : "Rest timer off this workout"}
        </p>
      )}

      {!previous && (target || starter) && (
        <p className={sizes.meta}>
          {/* "3 × 5" for a fixed rep target, like the preview (#991). */}
          Target: {target?.targetSets ?? starter?.sets ?? "—"}
          {targetRepsText ? ` × ${targetRepsText}` : starter ? " sets" : " × —"}
        </p>
      )}

      {dpr && (
        <div className="flex flex-col gap-0.5">
          {dprTargetLine(dpr, settings.units, workingTarget) && (
            <p id={`${fieldId}-prp-target`} className={`${sizes.meta} font-medium`}>
              {dprTargetLine(dpr, settings.units, workingTarget)}
            </p>
          )}
          {dprCalibrationLine(calibrationLogged ? null : dpr, settings.units) && (
            <p className={`${sizes.meta} font-medium`}>{dprCalibrationLine(dpr, settings.units)}</p>
          )}
          <p className={sizes.meta}>{dprWhyLine(dpr.decision, settings.units)}</p>
        </div>
      )}
      {rule && <p className={sizes.meta}>{ruleWhyLine(rule, settings.units)}</p>}

      {volumeSets !== null && target?.targetSets != null && volumeSets !== target.targetSets && (
        <p className={sizes.meta}>{dprVolumeLine(volumeSets, target.targetSets)}</p>
      )}

      {tempo && (
        <p className={`${sizes.meta} flex items-center gap-1`}>
          Tempo {formatTempo(tempo)}
          {tempoCues && (
            <button
              type="button"
              onClick={tempoCues.onToggle}
              aria-pressed={!tempoCues.muted}
              aria-label={tempoCues.muted ? "Tempo cues muted" : "Tempo cues on"}
              className="-my-3 flex min-h-11 min-w-11 items-center justify-center text-zinc-700 dark:text-zinc-300"
            >
              {tempoCues.muted ? (
                <VolumeX size={16} className="text-zinc-400 dark:text-zinc-500" />
              ) : (
                <Volume2 size={16} />
              )}
            </button>
          )}
        </p>
      )}

      {suggestedWeights && hasHistory && !suggestionsOpen && (
        <button
          type="button"
          onClick={() => setSuggestionsOpen(true)}
          className="flex min-h-11 items-center self-start text-xs font-medium text-zinc-500 underline underline-offset-4 dark:text-zinc-400"
        >
          Suggest weight
        </button>
      )}
      {suggestedWeights && (!hasHistory || suggestionsOpen) && (
        <div className="flex flex-col gap-1.5">
          <p className={sizes.meta}>Suggested for {suggestionReps} reps, by strength standard:</p>
          <div className="flex flex-wrap gap-1.5">
            {STRENGTH_STANDARD_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => updateDraft(nextIndex, { weight: String(suggestedWeights[tier]) })}
                className="min-h-11 rounded-full border border-zinc-300 px-2.5 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
              >
                {STRENGTH_TIER_LABELS[tier]} {suggestedWeights[tier]}
              </button>
            ))}
          </div>
        </div>
      )}

      {latestWindowPr && sets.some((set) => set.id === latestWindowPr.setId) && (
        <WindowPrCapsule pr={latestWindowPr.pr} units={settings.units} />
      )}

      <SessionSetTable
        fieldId={fieldId}
        large={large}
        showRpe={showRpe}
        showSetTypes={showSetTypes}
        hasDpr={dpr !== null}
        sets={sets}
        lastSet={lastSet}
        rowLabels={rowLabels}
        visiblePlannedIndices={visiblePlannedIndices}
        nextIndex={nextIndex}
        nextLabel={nextLabel}
        justLoggedId={justLoggedId}
        prSetIds={new Set(prsBySetId.keys())}
        windowPrDays={new Map([...windowPrsBySetId].map(([setId, pr]) => [setId, pr.days]))}
        sizes={sizes}
        weightLabel={settings.units}
        kindFor={(index) => draftFor(index).kind}
        onChangeKind={(index, kind) => updateDraft(index, { kind })}
        calibrationFor={isCalibrationRow}
        onToggleCalibration={
          canMarkCalibration
            ? (index) => updateDraft(index, { calibration: !isCalibrationRow(index) })
            : undefined
        }
        onToggleLoggedCalibration={
          canMarkCalibration
            ? (set) => void updateSetCalibration(set, set.calibration !== true)
            : undefined
        }
        onEdit={(set, patch) => void handleEdit(set, patch)}
        onChangeLoggedKind={(set, kind) => void handleChangeKind(set, kind)}
        onDelete={(set) => void handleDelete(set)}
        onUnlog={(set) => void handleUnlog(set)}
        onSkip={skipPlannedRow}
        renderInputs={(index) => {
          const draft = draftFor(index);
          return {
            weight: weightInputFor(index, draft),
            reps: repsInputFor(index, draft),
            rpe: rpeInputFor(index, draft),
          };
        }}
        renderLogButton={logButtonFor}
        repeatButton={repeatButton}
      />
      {rowProblem && (
        <p
          id={`${fieldId}-set-error`}
          role="alert"
          className="allow-pwa-select text-sm text-red-600 dark:text-red-400"
        >
          {rowProblem.message}
        </p>
      )}
      {(!large || visiblePlannedIndices.length === 0) && addSetButton}

      {undoableDelete.label && (
        <UndoBar label={undoableDelete.label} onUndo={() => void handleUndoDelete()} />
      )}

      {notesOpen ? (
        <label className={sizes.notesLabel}>
          Exercise notes
          <input
            ref={notesInputRef}
            type="text"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={() => void handleNotesBlur()}
            className={sizes.notesInput}
          />
        </label>
      ) : (
        <button
          type="button"
          onClick={() => {
            setNotesOpen(true);
            setFocusNotes(true);
          }}
          className="flex min-h-11 items-center self-start text-xs font-medium text-zinc-500 underline underline-offset-4 dark:text-zinc-400"
        >
          + Add note
        </button>
      )}

      {stickyEditing && (
        <StickyNoteDialog
          exerciseName={exercise ? exerciseDisplayName(exercise) : "this exercise"}
          note={stickyNote}
          onSave={(value) => void saveStickyNote(value)}
          onClose={closeSticky}
        />
      )}

      {restEditing && (
        <RestDialog
          exerciseName={exercise ? exerciseDisplayName(exercise) : "this exercise"}
          restSeconds={restSeconds}
          overridden={item.restSeconds != null}
          onSave={(seconds) => void saveRest(seconds)}
          onUseRoutineRest={() => {
            void saveItem({ restSeconds: null });
            setRestEditing(false);
          }}
          onClose={closeRest}
        />
      )}
      {tempoEditing && (
        <TempoDialog
          exerciseName={exercise ? exerciseDisplayName(exercise) : "Tempo"}
          tempo={item.tempo ?? null}
          // "" rather than null: cleared in this workout, not left as the routine's.
          onSave={(value) => {
            if (value) onTempoSet?.();
            void saveItem({ tempo: value ?? "" });
          }}
          onClose={closeTempo}
        />
      )}
      {detailOpen && (
        <ExerciseDetail id={item.exerciseId} userId={userId} onClose={() => setDetailOpen(false)} />
      )}
    </section>
  );
}
