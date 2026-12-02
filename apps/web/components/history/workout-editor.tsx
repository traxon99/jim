"use client";

import { type ExerciseAction, ExerciseActionsMenu } from "@/components/exercise-actions-menu";
import { ExercisePicker } from "@/components/exercise-picker";
import { FloatingCard } from "@/components/floating-card";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Bandage,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Feather,
  File,
  Hourglass,
  type IconComponent,
  Layers,
  MapPin,
  Plus,
  Scale,
  Timer,
  Trash2,
  Unlink,
  X,
  Zap,
} from "@/components/icons/solar";
import { PainScale } from "@/components/injuries/pain-scale";
import { LoadingText } from "@/components/loading-text";
import { NumberStepper } from "@/components/number-stepper";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { ExerciseDialog } from "@/components/workout/exercise-dialog";
import {
  RestDialog,
  TempoDialog,
  formatRest,
} from "@/components/workout/exercise-settings-dialogs";
import { SetKindMenu } from "@/components/workout/set-kind-menu";
import { type ExerciseRow, db } from "@/lib/db/schema";
import { useGyms } from "@/lib/gyms/use-gyms";
import { useInjuries } from "@/lib/injuries/use-injuries";
import { useToday } from "@/lib/pwa/use-today";
import {
  type SaveWorkoutEditResult,
  WorkoutEditError,
  loadWorkoutForEdit,
  saveWorkoutEdit,
} from "@/lib/sessions/edit-workout";
import { setNumberLabels } from "@/lib/sessions/set-kinds";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { showsRpe, showsSetTypes } from "@/lib/settings/features";
import { formatSetValue } from "@/lib/workout/set-field-edit";
import {
  type DraftExercise,
  type DraftSet,
  SESSION_INTENSITIES,
  SESSION_INTENSITY_LABELS,
  type SessionIntensity,
  type WorkoutDraft,
  dayKey,
  distanceUnitFor,
  exerciseDisplayName,
  formatTempo,
  injuryAreaLabel,
  isCardioExercise,
  nextSupersetGroup,
  normalizeDecimalInput,
  normalizeSupersets,
  parseTempo,
  supersetLabels,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * Edit mode for a finished workout (issue #882): the same screen, with every
 * value decided at workout time editable in place. Nothing is written until
 * Save, which hands the whole draft to `saveWorkoutEdit` in one go; X drops
 * it. The draft is seeded once, so a sync landing mid-edit can't replace
 * what's being typed (docs/LESSONS.md, #518).
 */

interface UiSet {
  key: string;
  setId: string | null;
  kind: DraftSet["kind"];
  weight: string;
  reps: string;
  rpe: string;
  rir: number | null;
  /** Seconds for a hold, minutes for cardio. */
  duration: string;
  distance: string;
  /** A calibration set (issue #912), kept as it was. */
  calibration: boolean;
  /** The values as loaded, so a changed box can show it. */
  initial: { weight: string; reps: string; rpe: string; duration: string; distance: string } | null;
}

interface UiExercise {
  key: string;
  sessionExerciseId: string | null;
  exerciseId: string;
  notes: string | null;
  restSeconds: number | null;
  tempo: string | null;
  supersetGroup: number | null;
  sets: UiSet[];
}

interface UiWorkout {
  name: string;
  notes: string;
  startedAt: Date;
  durationMinutes: number;
  routineId: string | null;
  gymId: string | null;
  intensity: SessionIntensity | null;
  bodyweight: string;
  exercises: UiExercise[];
}

type SetShape = "cardio" | "time" | "reps";

function shapeOf(exercise: ExerciseRow | undefined): SetShape {
  if (exercise && isCardioExercise(exercise)) return "cardio";
  if (exercise?.trackingType === "time") return "time";
  return "reps";
}

let keySeed = 0;
const nextKey = () => `k${++keySeed}`;

function durationText(seconds: number | null, shape: SetShape): string {
  if (seconds == null) return "";
  return shape === "cardio" ? formatSetValue(seconds / 60) : String(seconds);
}

function uiSetOf(set: DraftSet, shape: SetShape): UiSet {
  const values = {
    weight: formatSetValue(set.weight),
    reps: set.reps == null ? "" : String(set.reps),
    rpe: formatSetValue(set.rpe),
    duration: durationText(set.durationSeconds, shape),
    distance: formatSetValue(set.distance),
  };
  return {
    key: nextKey(),
    setId: set.setId,
    kind: set.kind,
    rir: set.rir,
    calibration: set.calibration === true,
    ...values,
    initial: values,
  };
}

function uiOf(draft: WorkoutDraft, shapes: (exerciseId: string) => SetShape): UiWorkout {
  return {
    name: draft.name ?? "",
    notes: draft.notes ?? "",
    startedAt: draft.startedAt,
    durationMinutes: Math.max(
      1,
      Math.round((draft.endedAt.getTime() - draft.startedAt.getTime()) / 60_000),
    ),
    routineId: draft.routineId,
    gymId: draft.gymId,
    intensity: draft.intensity,
    bodyweight: formatSetValue(draft.bodyweight),
    exercises: draft.exercises.map((exercise) => ({
      key: nextKey(),
      sessionExerciseId: exercise.sessionExerciseId,
      exerciseId: exercise.exerciseId,
      notes: exercise.notes,
      restSeconds: exercise.restSeconds,
      tempo: exercise.tempo,
      supersetGroup: exercise.supersetGroup,
      sets: exercise.sets.map((set) => uiSetOf(set, shapes(exercise.exerciseId))),
    })),
  };
}

function numberOrNull(text: string): number | null {
  if (text.trim() === "") return null;
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) ? value : Number.NaN;
}

function draftOf(ui: UiWorkout, shapes: (exerciseId: string) => SetShape): WorkoutDraft {
  return {
    name: ui.name.trim() || null,
    notes: ui.notes.trim() || null,
    startedAt: ui.startedAt,
    endedAt: new Date(ui.startedAt.getTime() + ui.durationMinutes * 60_000),
    routineId: ui.routineId,
    gymId: ui.gymId,
    intensity: ui.intensity,
    bodyweight: numberOrNull(ui.bodyweight),
    exercises: ui.exercises.map(
      (exercise): DraftExercise => ({
        sessionExerciseId: exercise.sessionExerciseId,
        exerciseId: exercise.exerciseId,
        notes: exercise.notes,
        restSeconds: exercise.restSeconds,
        tempo: exercise.tempo,
        supersetGroup: exercise.supersetGroup,
        sets: exercise.sets.map((set) => {
          const shape = shapes(exercise.exerciseId);
          const duration = numberOrNull(set.duration);
          return {
            setId: set.setId,
            kind: set.kind,
            weight: shape === "reps" ? numberOrNull(set.weight) : null,
            reps: shape === "reps" ? numberOrNull(set.reps) : null,
            rpe: shape === "reps" ? numberOrNull(set.rpe) : null,
            rir: set.rir,
            durationSeconds:
              duration == null ? null : Math.round(shape === "cardio" ? duration * 60 : duration),
            distance: shape === "cardio" ? numberOrNull(set.distance) : null,
            calibration: set.calibration,
          };
        }),
      }),
    ),
  };
}

const GROUP =
  "flex flex-col divide-y divide-zinc-900/10 rounded-2xl bg-white dark:divide-white/10 dark:bg-zinc-900";
const ROW = "relative flex min-h-12 min-w-0 items-center gap-3 px-4 text-[15px]";
const ROW_ICON = "h-5 w-5 shrink-0 text-zinc-500 dark:text-zinc-400";
const ROW_VALUE = "flex min-w-0 shrink items-center gap-1 text-zinc-500 dark:text-zinc-400";
const BOX =
  "h-11 w-full min-w-0 rounded-xl border-2 bg-zinc-100 px-1 text-center text-lg font-semibold tabular-nums text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50";
const BOX_SAME = "border-transparent";
const BOX_CHANGED = "border-accent";
/** How long after deleting a set another delete tap is ignored. */
const DELETE_GUARD_MS = 400;

const INTENSITY_ICONS: Record<SessionIntensity, IconComponent> = {
  light: Feather,
  maintain: ArrowRight,
  push: ArrowUp,
};

function timeValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function whenLabel(date: Date): string {
  return `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export function WorkoutEditor({
  sessionId,
  userId,
  onCancel,
  onSaved,
}: {
  sessionId: string;
  userId: string;
  onCancel: () => void;
  onSaved: (result: SaveWorkoutEditResult) => void;
}) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const routines = useLiveQuery(() => db.routines.toArray(), []);
  const gyms = useGyms();
  const injuryData = useInjuries();
  const exerciseById = useMemo(
    () => new Map((exercises ?? []).map((exercise) => [exercise.id, exercise])),
    [exercises],
  );
  const shapes = (exerciseId: string) => shapeOf(exerciseById.get(exerciseId));

  const [ui, setUi] = useState<UiWorkout | null>(null);
  const [pain, setPain] = useState<Map<string, number>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [whenOpen, setWhenOpen] = useState(false);
  const [picker, setPicker] = useState<{ mode: "add" } | { mode: "replace"; key: string } | null>(
    null,
  );
  const [dialog, setDialog] = useState<{ kind: "rest" | "tempo" | "note"; key: string } | null>(
    null,
  );
  const seeded = useRef(false);
  const fieldId = useId();
  const [loadError, setLoadError] = useState<string | null>(null);
  // A delete brings the next row's minus under the finger (#318): a second
  // tap that soon after is the same tap, not another delete.
  const lastDelete = useRef(0);

  // Seeded once (#518): the catalog has to be in for set shapes first.
  useEffect(() => {
    if (seeded.current || !exercises) return;
    seeded.current = true;
    const byId = new Map(exercises.map((exercise) => [exercise.id, exercise]));
    loadWorkoutForEdit(sessionId)
      .then((loaded) => {
        setUi(uiOf(loaded.draft, (id) => shapeOf(byId.get(id))));
        setPain(loaded.pain);
      })
      .catch((caught: unknown) => {
        setLoadError(
          caught instanceof WorkoutEditError ? caught.message : "Couldn't open this workout.",
        );
      });
  }, [exercises, sessionId]);

  if (loadError) {
    return (
      <main className="route-fade flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p role="alert" className="text-zinc-500 dark:text-zinc-400">
          {loadError}
        </p>
        <button type="button" onClick={onCancel} className="press font-semibold text-accent">
          Back to workout
        </button>
      </main>
    );
  }

  if (!ui || !exercises) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }

  const units = settings.units;
  const rpeShown = showsRpe(settings);
  const kindsShown = showsSetTypes(settings);
  const labels = supersetLabels(
    ui.exercises.map((exercise) => ({ id: exercise.key, supersetGroup: exercise.supersetGroup })),
  );

  function update(patch: Partial<UiWorkout>) {
    setUi((current) => (current ? { ...current, ...patch } : current));
  }

  function updateExercises(change: (list: UiExercise[]) => UiExercise[]) {
    setUi((current) => {
      if (!current) return current;
      const list = change(current.exercises);
      const fixes = new Map(
        normalizeSupersets(
          list.map((exercise) => ({ id: exercise.key, supersetGroup: exercise.supersetGroup })),
        ).map((fix) => [fix.id, fix.supersetGroup]),
      );
      return {
        ...current,
        exercises: list.map((exercise) =>
          fixes.has(exercise.key)
            ? { ...exercise, supersetGroup: fixes.get(exercise.key) ?? null }
            : exercise,
        ),
      };
    });
  }

  function updateExercise(key: string, patch: Partial<UiExercise>) {
    updateExercises((list) =>
      list.map((exercise) => (exercise.key === key ? { ...exercise, ...patch } : exercise)),
    );
  }

  function updateSet(exerciseKey: string, setKey: string, patch: Partial<UiSet>) {
    updateExercises((list) =>
      list.map((exercise) =>
        exercise.key === exerciseKey
          ? {
              ...exercise,
              sets: exercise.sets.map((set) => (set.key === setKey ? { ...set, ...patch } : set)),
            }
          : exercise,
      ),
    );
  }

  function addSet(exerciseKey: string) {
    updateExercises((list) =>
      list.map((exercise) => {
        if (exercise.key !== exerciseKey) return exercise;
        const last = exercise.sets[exercise.sets.length - 1];
        const added: UiSet = {
          key: nextKey(),
          setId: null,
          kind: last && last.kind !== "warmup" ? last.kind : "working",
          weight: last?.weight ?? "",
          reps: last?.reps ?? "",
          rpe: "",
          rir: null,
          duration: last?.duration ?? "",
          distance: last?.distance ?? "",
          calibration: false,
          initial: null,
        };
        return { ...exercise, sets: [...exercise.sets, added] };
      }),
    );
  }

  function move(key: string, by: -1 | 1) {
    updateExercises((list) => {
      const index = list.findIndex((exercise) => exercise.key === key);
      const target = index + by;
      if (index < 0 || target < 0 || target >= list.length) return list;
      const next = [...list];
      const [item] = next.splice(index, 1);
      if (item) next.splice(target, 0, item);
      return next;
    });
  }

  function addExercises(ids: string[]) {
    updateExercises((list) => {
      const group =
        ids.length > 1
          ? nextSupersetGroup(
              list.map((exercise) => ({ id: exercise.key, supersetGroup: exercise.supersetGroup })),
            )
          : null;
      return [
        ...list,
        ...ids.map((exerciseId) => ({
          key: nextKey(),
          sessionExerciseId: null,
          exerciseId,
          notes: null,
          restSeconds: null,
          tempo: null,
          supersetGroup: group,
          sets: [
            {
              key: nextKey(),
              setId: null,
              kind: "working" as const,
              weight: "",
              reps: "",
              rpe: "",
              rir: null,
              duration: "",
              distance: "",
              calibration: false,
              initial: null,
            },
          ],
        })),
      ];
    });
  }

  async function save() {
    if (!ui || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveWorkoutEdit(sessionId, draftOf(ui, shapes), pain);
      onSaved(result);
    } catch (caught) {
      if (caught instanceof WorkoutEditError) setError(caught.message);
      else setError("Couldn't save the workout.");
    } finally {
      setSaving(false);
    }
  }

  const liveRoutines = (routines ?? []).filter(
    (routine) => !routine.deletedAt && (!routine.oneOff || routine.id === ui.routineId),
  );
  const liveGyms = (gyms ?? []).filter((gym) => !gym.deletedAt || gym.id === ui.gymId);
  const gymName = liveGyms.find((gym) => gym.id === ui.gymId)?.name ?? "None";
  const routineName = liveRoutines.find((routine) => routine.id === ui.routineId)?.name ?? "None";
  const injuryById = new Map((injuryData?.injuries ?? []).map((injury) => [injury.id, injury]));
  const dialogExercise = dialog
    ? ui.exercises.find((exercise) => exercise.key === dialog.key)
    : null;
  const dialogName = dialogExercise
    ? exerciseDisplayName(exerciseById.get(dialogExercise.exerciseId) ?? { name: "Exercise" })
    : "";
  const replacing =
    picker?.mode === "replace"
      ? ui.exercises.find((exercise) => exercise.key === picker.key)
      : null;

  return (
    <main className="route-fade flex flex-1 flex-col">
      <header className="sticky top-(--top-inset) z-10 isolate flex w-full items-center justify-between gap-3 px-4 pt-3 pb-3">
        <div aria-hidden="true" className="floating-header-backdrop" />
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel editing"
          className="press flex min-h-11 min-w-11 items-center justify-center rounded-full bg-zinc-900/[0.07] text-zinc-900 dark:bg-white/[0.12] dark:text-zinc-100"
        >
          <X className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="press min-h-11 rounded-full bg-accent px-6 text-base font-semibold text-accent-foreground disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </header>

      <div className="flex w-full flex-1 flex-col gap-3 px-4 pt-1 pb-6">
        {error && (
          <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-500">
            {error}
          </p>
        )}
        <input
          aria-label="Workout name"
          value={ui.name}
          onChange={(event) => update({ name: event.target.value })}
          placeholder="Workout"
          className="h-14 w-full min-w-0 rounded-2xl bg-white px-4 text-[28px]! font-bold tracking-[-0.02em] text-zinc-950 placeholder:text-zinc-400 dark:bg-zinc-900 dark:text-zinc-50"
        />

        <div className={GROUP}>
          <button
            type="button"
            onClick={() => setWhenOpen(true)}
            className={`${ROW} w-full text-left`}
          >
            <CalendarDays className={ROW_ICON} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate tabular-nums">{whenLabel(ui.startedAt)}</span>
            <span className={ROW_VALUE}>
              <span className="tabular-nums">{ui.durationMinutes} min</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
          <label className={ROW}>
            <MapPin className={ROW_ICON} aria-hidden="true" />
            <span className="flex-1">Gym</span>
            <span className={ROW_VALUE}>
              <span className="truncate text-zinc-950 dark:text-zinc-50">{gymName}</span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </span>
            <select
              aria-label="Gym"
              value={ui.gymId ?? ""}
              onChange={(event) => update({ gymId: event.target.value || null })}
              className="absolute inset-0 h-full w-full min-w-0 opacity-0"
            >
              <option value="">None</option>
              {liveGyms.map((gym) => (
                <option key={gym.id} value={gym.id}>
                  {gym.name}
                </option>
              ))}
            </select>
          </label>
          <label className={ROW}>
            <ClipboardList className={ROW_ICON} aria-hidden="true" />
            <span className="flex-1">Routine</span>
            <span className={ROW_VALUE}>
              <span className="truncate text-zinc-950 dark:text-zinc-50">{routineName}</span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </span>
            <select
              aria-label="Routine"
              value={ui.routineId ?? ""}
              onChange={(event) => update({ routineId: event.target.value || null })}
              className="absolute inset-0 h-full w-full min-w-0 opacity-0"
            >
              <option value="">None</option>
              {liveRoutines.map((routine) => (
                <option key={routine.id} value={routine.id}>
                  {routine.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={GROUP}>
          {settings.dprEnabled && (
            <div className={`${ROW} py-1.5`}>
              <Zap className={ROW_ICON} aria-hidden="true" />
              <span className="flex-1">Effort</span>
              <fieldset className={`${SEGMENTED_TRACK} min-w-0 max-w-[15.5rem] flex-1`}>
                <legend className="sr-only">Effort</legend>
                {SESSION_INTENSITIES.map((option) => {
                  const Icon = INTENSITY_ICONS[option];
                  const active = ui.intensity === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ intensity: active ? null : option })}
                      className={`gap-1 px-1 text-[13px]! ${segmentClass(active)}`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {SESSION_INTENSITY_LABELS[option].replace("Go light", "Light")}
                      </span>
                    </button>
                  );
                })}
              </fieldset>
            </div>
          )}
          <label className={ROW}>
            <Scale className={ROW_ICON} aria-hidden="true" />
            <span className="flex-1">Bodyweight</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Bodyweight"
              value={ui.bodyweight}
              onChange={(event) =>
                update({ bodyweight: normalizeDecimalInput(event.target.value) })
              }
              placeholder="–"
              className="h-10 w-20 min-w-0 rounded-lg bg-zinc-100 px-2 text-right text-base font-medium tabular-nums dark:bg-zinc-800"
            />
            <span className="w-5 text-zinc-500 dark:text-zinc-400">{units}</span>
          </label>
          {[...pain.entries()].map(([injuryId, level]) => {
            const injury = injuryById.get(injuryId);
            const label = injury ? injuryAreaLabel(injury.area, injury.side) : "Pain";
            return (
              <div key={injuryId} className="px-4 py-3">
                <PainScale
                  value={level}
                  label={`${label} pain that day`}
                  title={
                    <span className="flex items-center gap-2 text-[15px] font-normal">
                      <Bandage className={ROW_ICON} aria-hidden="true" />
                      {label}
                    </span>
                  }
                  onChange={(next) => setPain((current) => new Map(current).set(injuryId, next))}
                />
              </div>
            );
          })}
        </div>

        <div className={GROUP}>
          <label className={`${ROW} items-start py-3`}>
            <File className={`${ROW_ICON} mt-0.5`} aria-hidden="true" />
            <textarea
              aria-label="Notes"
              value={ui.notes}
              onChange={(event) => update({ notes: event.target.value })}
              placeholder="Notes"
              rows={ui.notes ? 3 : 1}
              className="min-w-0 flex-1 resize-none bg-transparent text-base placeholder:text-zinc-400"
            />
          </label>
        </div>

        {ui.exercises.map((exercise, index) => {
          const row = exerciseById.get(exercise.exerciseId);
          const shape = shapeOf(row);
          const name = exerciseDisplayName(row ?? { name: "Unknown exercise" });
          const setLabels = setNumberLabels(exercise.sets.map((set) => set.kind));
          const superset = labels.get(exercise.key);
          const nextExercise = ui.exercises[index + 1];
          const linkedToNext =
            nextExercise != null &&
            exercise.supersetGroup != null &&
            exercise.supersetGroup === nextExercise.supersetGroup;
          const actions: ExerciseAction[] = [
            {
              label: "Replace exercise",
              icon: ArrowUpDown,
              onSelect: () => setPicker({ mode: "replace", key: exercise.key }),
            },
            {
              label: "Rest",
              icon: Timer,
              onSelect: () => setDialog({ kind: "rest", key: exercise.key }),
            },
            ...(shape === "reps"
              ? [
                  {
                    label: "Tempo",
                    icon: Hourglass,
                    onSelect: () => setDialog({ kind: "tempo", key: exercise.key }),
                  },
                ]
              : []),
            ...(superset
              ? [
                  {
                    label: "Leave superset",
                    icon: Unlink,
                    onSelect: () => updateExercise(exercise.key, { supersetGroup: null }),
                  },
                ]
              : []),
            ...(nextExercise && !linkedToNext
              ? [
                  {
                    label: "Superset with next",
                    icon: Layers,
                    onSelect: () => {
                      const group =
                        exercise.supersetGroup ??
                        nextSupersetGroup(
                          ui.exercises.map((item) => ({
                            id: item.key,
                            supersetGroup: item.supersetGroup,
                          })),
                        );
                      updateExercises((list) =>
                        list.map((item) =>
                          item.key === exercise.key || item.key === nextExercise.key
                            ? { ...item, supersetGroup: group }
                            : item,
                        ),
                      );
                    },
                  },
                ]
              : []),
            {
              label: "Note",
              icon: File,
              onSelect: () => setDialog({ kind: "note", key: exercise.key }),
            },
            ...(index > 0
              ? [{ label: "Move up", icon: ArrowUp, onSelect: () => move(exercise.key, -1) }]
              : []),
            ...(index < ui.exercises.length - 1
              ? [{ label: "Move down", icon: ArrowDown, onSelect: () => move(exercise.key, 1) }]
              : []),
            {
              label: "Remove",
              icon: Trash2,
              destructive: true,
              onSelect: () =>
                updateExercises((list) => list.filter((item) => item.key !== exercise.key)),
            },
          ];
          const tempo = parseTempo(exercise.tempo);
          const columns =
            shape === "reps"
              ? rpeShown
                ? "grid-cols-[2.5rem_1fr_1fr_3.5rem_2.25rem]"
                : "grid-cols-[2.5rem_1fr_1fr_2.25rem]"
              : "grid-cols-[2.5rem_1fr_1fr_2.25rem]";
          return (
            <section
              key={exercise.key}
              className="relative flex flex-col rounded-[18px] bg-white px-3 pt-3 pb-1 dark:bg-zinc-900"
            >
              <div className="flex min-w-0 items-center gap-2 pl-1">
                <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{name}</h2>
                <ExerciseActionsMenu actions={actions} />
              </div>
              {(superset || exercise.restSeconds != null || tempo || exercise.notes) && (
                <div className="flex flex-wrap gap-1.5 px-1 pt-1">
                  {superset && <Chip icon={Layers}>Superset {superset.replace(/\d+$/, "")}</Chip>}
                  {exercise.restSeconds != null && (
                    <Chip icon={Timer}>Rest {formatRest(exercise.restSeconds)}</Chip>
                  )}
                  {tempo && <Chip icon={Hourglass}>Tempo {formatTempo(tempo)}</Chip>}
                  {exercise.notes && <Chip icon={File}>{exercise.notes}</Chip>}
                </div>
              )}
              <div
                className={`grid ${columns} items-center gap-x-2 px-1 pt-3 pb-1 text-xs font-medium text-zinc-500`}
              >
                <span>Set</span>
                {shape === "reps" ? (
                  <>
                    <span className="text-center">{units}</span>
                    <span className="text-center">Reps</span>
                    {rpeShown && <span className="text-center">RPE</span>}
                  </>
                ) : (
                  <>
                    <span className="text-center">{shape === "cardio" ? "Min" : "Sec"}</span>
                    <span className="text-center">
                      {shape === "cardio" ? distanceUnitFor(units) : ""}
                    </span>
                  </>
                )}
                <span />
              </div>
              {exercise.sets.map((set, setIndex) => {
                type Field = "weight" | "reps" | "rpe" | "duration" | "distance";
                const same = (field: Field) =>
                  set.initial != null && set.initial[field] === set[field];
                const box = (field: Field) => `${BOX} ${same(field) ? BOX_SAME : BOX_CHANGED}`;
                // The ring says "changed" in color; this says it in words.
                const edited = (field: Field) => (same(field) ? "" : ", changed");
                const label = setLabels[setIndex] ?? "";
                return (
                  <div key={set.key} className={`grid ${columns} items-center gap-x-2 px-1 py-1`}>
                    <SetKindMenu
                      label={label}
                      kind={set.kind}
                      showKinds={kindsShown}
                      onChange={(kind) => updateSet(exercise.key, set.key, { kind })}
                    />
                    {shape === "reps" ? (
                      <>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Set ${label} ${units}${edited("weight")}`}
                          value={set.weight}
                          onChange={(event) =>
                            updateSet(exercise.key, set.key, {
                              weight: normalizeDecimalInput(event.target.value),
                            })
                          }
                          className={box("weight")}
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`Set ${label} reps${edited("reps")}`}
                          value={set.reps}
                          onChange={(event) =>
                            updateSet(exercise.key, set.key, {
                              reps: event.target.value.replace(/\D/g, ""),
                            })
                          }
                          className={box("reps")}
                        />
                        {rpeShown && (
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Set ${label} RPE${edited("rpe")}`}
                            value={set.rpe}
                            placeholder="–"
                            onChange={(event) =>
                              updateSet(exercise.key, set.key, {
                                rpe: normalizeDecimalInput(event.target.value),
                              })
                            }
                            className={`${box("rpe")} text-base font-medium text-zinc-600 dark:text-zinc-300`}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Set ${label} ${shape === "cardio" ? "minutes" : "seconds"}${edited("duration")}`}
                          value={set.duration}
                          onChange={(event) =>
                            updateSet(exercise.key, set.key, {
                              duration: normalizeDecimalInput(event.target.value),
                            })
                          }
                          className={box("duration")}
                        />
                        {shape === "cardio" ? (
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Set ${label} distance${edited("distance")}`}
                            value={set.distance}
                            onChange={(event) =>
                              updateSet(exercise.key, set.key, {
                                distance: normalizeDecimalInput(event.target.value),
                              })
                            }
                            className={box("distance")}
                          />
                        ) : (
                          <span />
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete set ${label}`}
                      onClick={() => {
                        const now = Date.now();
                        if (now - lastDelete.current < DELETE_GUARD_MS) return;
                        lastDelete.current = now;
                        updateExercises((list) =>
                          list.map((item) =>
                            item.key === exercise.key
                              ? {
                                  ...item,
                                  sets: item.sets.filter((other) => other.key !== set.key),
                                }
                              : item,
                          ),
                        );
                      }}
                      className="press flex min-h-11 min-w-9 items-center justify-center justify-self-end"
                    >
                      <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-red-600 dark:bg-red-500">
                        <span className="h-0.5 w-3 rounded-full bg-white" />
                      </span>
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => addSet(exercise.key)}
                className="press flex min-h-11 items-center gap-1.5 self-start px-1.5 text-sm font-semibold"
              >
                <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                Add set
              </button>
            </section>
          );
        })}

        <button
          type="button"
          onClick={() => setPicker({ mode: "add" })}
          className="press flex min-h-12 items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-zinc-300 text-[15px] font-semibold dark:border-zinc-700"
        >
          <Plus className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          Add exercise
        </button>
      </div>

      {whenOpen && (
        <WhenSheet
          startedAt={ui.startedAt}
          durationMinutes={ui.durationMinutes}
          fieldId={fieldId}
          onDone={(startedAt, durationMinutes) => {
            update({ startedAt, durationMinutes });
            setWhenOpen(false);
          }}
          onClose={() => setWhenOpen(false)}
        />
      )}

      {picker && (
        <ExercisePicker
          userId={userId}
          mode={picker.mode}
          excludeExerciseIds={new Set(ui.exercises.map((exercise) => exercise.exerciseId))}
          onClose={() => setPicker(null)}
          onPick={(ids) => {
            const current = picker;
            setPicker(null);
            if (current.mode === "replace") {
              const [id] = ids;
              if (id && replacing) updateExercise(replacing.key, { exerciseId: id });
            } else {
              addExercises(ids);
            }
          }}
        />
      )}

      {dialog?.kind === "rest" && dialogExercise && (
        <RestDialog
          exerciseName={dialogName}
          restSeconds={dialogExercise.restSeconds ?? Number(settings.defaultRestSeconds ?? 90)}
          overridden={dialogExercise.restSeconds != null}
          onSave={(seconds) => {
            updateExercise(dialogExercise.key, { restSeconds: Math.max(0, Math.round(seconds)) });
            setDialog(null);
          }}
          onUseRoutineRest={() => {
            updateExercise(dialogExercise.key, { restSeconds: null });
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "tempo" && dialogExercise && (
        <TempoDialog
          exerciseName={dialogName}
          tempo={dialogExercise.tempo}
          onSave={(tempo) => updateExercise(dialogExercise.key, { tempo })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "note" && dialogExercise && (
        <NoteDialog
          note={dialogExercise.notes}
          onSave={(notes) => {
            updateExercise(dialogExercise.key, { notes: notes.trim() || null });
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}

function Chip({ icon: Icon, children }: { icon: IconComponent; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-zinc-100 px-2 py-0.5 text-[12.5px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{children}</span>
    </span>
  );
}

function NoteDialog({
  note,
  onSave,
  onClose,
}: {
  note: string | null;
  onSave: (value: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(note ?? "");
  return (
    <ExerciseDialog title="Note" onClose={onClose}>
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={3}
        aria-label="Note"
        className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-950 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 px-3 text-sm font-medium text-zinc-600 dark:text-zinc-400"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave(draft)}
          className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground"
        >
          Done
        </button>
      </div>
    </ExerciseDialog>
  );
}

const WEEKDAYS = [
  ["sun", "S"],
  ["mon", "M"],
  ["tue", "T"],
  ["wed", "W"],
  ["thu", "T"],
  ["fri", "F"],
  ["sat", "S"],
] as const;
const BLANKS = ["b0", "b1", "b2", "b3", "b4", "b5"] as const;

/**
 * When the workout was: a month calendar (days with workouts dotted, nothing
 * after today), the start time and how long it lasted.
 */
function WhenSheet({
  startedAt,
  durationMinutes,
  fieldId,
  onDone,
  onClose,
}: {
  startedAt: Date;
  durationMinutes: number;
  fieldId: string;
  onDone: (startedAt: Date, durationMinutes: number) => void;
  onClose: () => void;
}) {
  const [day, setDay] = useState(
    () => new Date(startedAt.getFullYear(), startedAt.getMonth(), startedAt.getDate()),
  );
  const [month, setMonth] = useState(() => new Date(day.getFullYear(), day.getMonth(), 1));
  const [time, setTime] = useState(() => timeValue(startedAt));
  const [duration, setDuration] = useState(String(durationMinutes));
  const workoutDays = useLiveQuery(async () => {
    const rows = await db.sessions.toArray();
    return new Set(
      rows.filter((row) => !row.deletedAt && row.endedAt).map((row) => dayKey(row.startedAt)),
    );
  }, []);
  const today = useToday();
  const todayKey = dayKey(today);
  const first = month.getDay();
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const nextMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  const headingId = `${fieldId}-when`;

  function done(close: () => void) {
    const [hours, minutes] = time.split(":").map(Number);
    const start = new Date(day);
    start.setHours(hours ?? 0, minutes ?? 0, 0, 0);
    const length = Math.max(1, Math.round(Number(duration) || durationMinutes));
    onDone(start, length);
    close();
  }

  return (
    <FloatingCard labelledBy={headingId} onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex flex-col gap-2 px-[18px] pt-4 pb-[18px]">
          <div className="flex items-center justify-between">
            <h2 id={headingId} className="text-xl font-bold">
              When
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="press flex min-h-11 min-w-11 items-center justify-center rounded-full bg-zinc-900/[0.07] dark:bg-white/[0.12]"
            >
              <X className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center justify-between px-1">
            <span className="font-semibold">
              {month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            </span>
            <span className="flex">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                className="press flex min-h-11 min-w-11 items-center justify-center text-zinc-500"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next month"
                disabled={nextMonth > today}
                onClick={() => setMonth(nextMonth)}
                className="press flex min-h-11 min-w-11 items-center justify-center text-zinc-500 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div className="grid grid-cols-7 text-center">
            {WEEKDAYS.map(([key, weekday]) => (
              <span key={key} className="pb-1 text-[11px] font-semibold text-zinc-400">
                {weekday}
              </span>
            ))}
            {BLANKS.slice(0, first).map((key) => (
              <span key={key} />
            ))}
            {Array.from({ length: daysInMonth }, (_, index) => {
              const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
              const key = dayKey(date);
              const selected = key === dayKey(day);
              const future = key > todayKey;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={future}
                  aria-pressed={selected}
                  aria-label={`${date.toLocaleDateString(undefined, { month: "long", day: "numeric" })}${
                    workoutDays?.has(key) ? ", workout logged" : ""
                  }`}
                  onClick={() => setDay(date)}
                  className="relative flex h-10 items-center justify-center tabular-nums disabled:opacity-30"
                >
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full ${
                      selected
                        ? "bg-accent font-semibold text-accent-foreground"
                        : key === todayKey
                          ? "font-semibold text-red-600 dark:text-red-500"
                          : ""
                    }`}
                  >
                    {index + 1}
                  </span>
                  {!selected && workoutDays?.has(key) && (
                    <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-zinc-400" />
                  )}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 border-t border-zinc-900/10 pt-3 dark:border-white/10">
            <label className="flex min-w-0 flex-col gap-0.5 rounded-2xl bg-zinc-100 px-3 py-1.5 dark:bg-zinc-800/70">
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Start</span>
              <input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                className="h-11 w-full min-w-0 bg-transparent text-lg font-semibold tabular-nums"
              />
            </label>
            <NumberStepper
              label="Duration"
              value={duration}
              onChange={setDuration}
              onCommit={setDuration}
              step={5}
              min={1}
              unit="min"
            />
          </div>
          <button
            type="button"
            onClick={() => done(close)}
            className="press mt-2 min-h-[52px] rounded-full bg-accent text-[17px] font-semibold text-accent-foreground"
          >
            Done
          </button>
        </div>
      )}
    </FloatingCard>
  );
}
