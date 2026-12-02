"use client";

import { ExercisePicker } from "@/components/exercise-picker";
import { Plus } from "@/components/icons/solar";
import {
  type DprBlockLiftRow,
  type DprBlockRow,
  type ExerciseRow,
  type ProgramRow,
  type SettingsRow,
  db,
} from "@/lib/db/schema";
import { updateBlockFocus } from "@/lib/dpr/block";
import type { DprSnapshot } from "@/lib/dpr/data";
import { setProgramGoal, setTierOverride } from "@/lib/dpr/goal";
import { patchSettings, showsPrpTiers } from "@/lib/settings";
import {
  DPR_PRESET_NAMES,
  type DprPresetName,
  LIFT_TIERS,
  LIFT_TIER_LABELS,
  type LiftTier,
  exerciseDisplayName,
  isDprFocusable,
  isLiftTier,
  isRollingPhase,
  liftTier,
  parseTierOverrides,
  programDprGoal,
  prpFocusOptions,
} from "@jim/core";
import { useMemo, useState } from "react";
import { GoalPicker } from "./goal-picker";
import { PRESET_LABELS, presetSummary } from "./labels";

/**
 * Mid-block changes (issue #211): the preset only changes future calls —
 * goals stay as the block set them — and focus adds or removes lifts.
 * The list offers every program lift with a recorded weight plus the recent
 * top lifts, with no cap (issue #889); Add lift picks any weighted exercise
 * (issue #887).
 */
export function BlockEditor({
  block,
  lifts,
  exercises,
  snapshot,
  settings,
  programLiftIds,
  program,
}: {
  block: DprBlockRow;
  lifts: readonly DprBlockLiftRow[];
  exercises: readonly ExerciseRow[];
  snapshot: DprSnapshot;
  settings: SettingsRow;
  /** Exercises in the block's program, in program order (issue #889). */
  programLiftIds: readonly string[];
  /** The block's program, else the active one: where the PRP goal lives (issue #907). */
  program: ProgramRow | null;
}) {
  const current = useMemo(() => lifts.map((lift) => lift.exerciseId), [lifts]);
  const [focus, setFocus] = useState<string[]>(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Lifts picked from the catalog stay listed, so they can be unticked again.
  const [picked, setPicked] = useState<ExerciseRow[]>([]);

  // Current and picked lifts stay listed even if they're not offered.
  const options = useMemo(() => {
    const byId = new Map(exercises.map((exercise) => [exercise.id, exercise]));
    const candidates = prpFocusOptions({
      history: snapshot.history,
      usageRows: snapshot.usageRows,
      exercises,
      programExerciseIds: programLiftIds,
      now: new Date(),
    });
    for (const exercise of picked) byId.set(exercise.id, exercise);
    const extra = [...new Set([...current, ...picked.map((exercise) => exercise.id)])]
      .filter((id) => !candidates.some((c) => c.id === id))
      .map((id) => byId.get(id))
      .filter((exercise): exercise is ExerciseRow => exercise !== undefined);
    return [...extra, ...candidates];
  }, [exercises, snapshot, current, picked, programLiftIds]);
  const listedIds = useMemo(() => new Set(options.map((exercise) => exercise.id)), [options]);

  const changed = focus.length !== current.length || focus.some((id, i) => current[i] !== id);

  async function savePreset(preset: DprPresetName) {
    setError(null);
    const result = await patchSettings({ dprAggressiveness: preset });
    if (!result.ok) setError(result.error);
  }

  async function saveGoal(goal: Parameters<typeof setProgramGoal>[1]) {
    if (!program) return;
    setError(null);
    try {
      await setProgramGoal(program, goal);
    } catch {
      setError("Couldn't save. Try again.");
    }
  }

  const tierOverrides = parseTierOverrides(settings.dprTierOverrides);
  const showTiers = showsPrpTiers(settings);

  async function saveTier(exerciseId: string, tier: LiftTier | null) {
    setError(null);
    const result = await setTierOverride(settings.dprTierOverrides, exerciseId, tier);
    if (!result.ok) setError(result.error);
  }

  async function saveFocus() {
    setSaving(true);
    setError(null);
    try {
      await updateBlockFocus(block, lifts, focus, snapshot);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function toggle(id: string) {
    setFocus((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  }

  return (
    <section className="flex flex-col gap-4">
      {program && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
            Goal
          </h2>
          <GoalPicker value={programDprGoal(program)} onChange={(goal) => void saveGoal(goal)} />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
          Aggressiveness
        </h2>
        {DPR_PRESET_NAMES.map((preset) => (
          <button
            key={preset}
            type="button"
            aria-pressed={settings.dprAggressiveness === preset}
            onClick={() => void savePreset(preset)}
            className={`flex min-h-11 flex-col items-start gap-0.5 rounded-lg border px-4 py-3 text-left ${
              settings.dprAggressiveness === preset
                ? "border-accent"
                : "border-zinc-300 dark:border-zinc-700"
            }`}
          >
            <span className="text-base font-medium">{PRESET_LABELS[preset]}</span>
            <span className="text-xs text-zinc-500 dark:text-zinc-500">
              {presetSummary(preset, block.experience, isRollingPhase(block))}
            </span>
          </button>
        ))}
        {!isRollingPhase(block) && (
          <p className="text-xs text-zinc-500 dark:text-zinc-500">
            Changes future weight calls. This block's goals stay as they are.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
          Focused lifts ({focus.length})
        </h2>
        <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
          {options.map((exercise) => (
            <li key={exercise.id}>
              <label className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate">{exerciseDisplayName(exercise)}</span>
                <input
                  type="checkbox"
                  checked={focus.includes(exercise.id)}
                  onChange={() => toggle(exercise.id)}
                  className="h-5 w-5 shrink-0 accent-accent"
                />
              </label>
              {showTiers && focus.includes(exercise.id) && (
                <TierSelect
                  exercise={exercise}
                  override={tierOverrides[exercise.id]}
                  onChange={(value) => void saveTier(exercise.id, value)}
                />
              )}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="flex min-h-11 items-center gap-2 self-start text-sm font-medium"
        >
          <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          Add lift
        </button>
        {changed && (
          <button
            type="button"
            disabled={saving || focus.length === 0}
            onClick={() => void saveFocus()}
            className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save focus"}
          </button>
        )}
      </div>

      {picking && (
        <ExercisePicker
          userId={block.userId}
          mode="replace"
          title="Add lift"
          excludeExerciseIds={listedIds}
          include={isDprFocusable}
          onPick={async ([exerciseId]) => {
            setPicking(false);
            if (!exerciseId) return;
            // Read from Dexie: an exercise just created in the picker isn't in props yet.
            const exercise = await db.exercises.get(exerciseId);
            if (!exercise || !isDprFocusable(exercise)) {
              setError("PRP needs a weighted lift.");
              return;
            }
            setError(null);
            setPicked((list) => [...list, exercise]);
            setFocus((list) => (list.includes(exerciseId) ? list : [...list, exerciseId]));
          }}
          onClose={() => setPicking(false)}
        />
      )}

      {error && <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{error}</p>}
    </section>
  );
}

/** A lift's tier (Advanced, issue #907). Picking the inferred tier clears the override. */
function TierSelect({
  exercise,
  override,
  onChange,
}: {
  exercise: ExerciseRow;
  override: LiftTier | undefined;
  onChange: (tier: LiftTier | null) => void;
}) {
  const inferred = liftTier(exercise);
  return (
    <select
      aria-label={`${exerciseDisplayName(exercise)} tier`}
      value={override ?? inferred}
      onChange={(event) => {
        const tier = event.target.value;
        if (isLiftTier(tier)) onChange(tier === inferred ? null : tier);
      }}
      className="mb-2 min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-white px-3 text-base text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
    >
      {LIFT_TIERS.map((tier) => (
        <option key={tier} value={tier}>
          {LIFT_TIER_LABELS[tier]}
        </option>
      ))}
    </select>
  );
}
