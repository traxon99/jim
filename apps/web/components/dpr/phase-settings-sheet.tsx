"use client";

import { ExercisePicker } from "@/components/exercise-picker";
import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { FloatingCard } from "@/components/floating-card";
import { SheetClose } from "@/components/garmin/sheet-close";
import { ArrowUpDown, ChevronRight, CircleMinus, Plus } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { SWITCH_CLASS } from "@/components/switch-class";
import {
  type DprBlockLiftRow,
  type DprBlockRow,
  type ExerciseRow,
  type ProgramRow,
  type SettingsRow,
  db,
} from "@/lib/db/schema";
import { updateBlockFocus } from "@/lib/dpr/block";
import type { DprContext } from "@/lib/dpr/calls";
import type { DprSnapshot } from "@/lib/dpr/data";
import { setProgramGoal, setTierOverride } from "@/lib/dpr/goal";
import { changeRotation } from "@/lib/dpr/rotation";
import { patchSettings, showsPrpRotation, showsPrpTiers } from "@/lib/settings";
import {
  DPR_GOALS,
  DPR_GOAL_LABELS,
  DPR_PRESET_NAMES,
  DPR_ROTATION_COUNT_MAX,
  type DprPresetName,
  LIFT_TIERS,
  LIFT_TIER_LABELS,
  type LiftTier,
  exerciseDisplayName,
  isDprFocusable,
  isLiftTier,
  isRollingPhase,
  liftTier,
  parseRotationConfig,
  parseTierOverrides,
  programDprGoal,
} from "@jim/core";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PRESET_LABELS } from "./labels";

const ROW = "flex min-h-[52px] items-center gap-3 px-4";
const ROW_DIVIDER = "border-t border-zinc-200/80 dark:border-zinc-800";
const GROUP = "surface flex flex-col overflow-hidden px-0! py-1!";
const ROUND_BUTTON =
  "press flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40";

/**
 * Everything about the running block or phase in one sheet (issue #980),
 * behind the sliders button on Progression: goal, push preset, the focused
 * lifts with their tiers, the rotation's pushed count, mesocycle mode,
 * weight steps and ending it. The preset only changes future calls, and
 * focus adds or removes lifts (issue #211); Add lift picks any weighted
 * exercise (issue #887).
 */
export function PhaseSettingsSheet({
  block,
  lifts,
  context,
  snapshot,
  settings,
  program,
  busy,
  onVolumeMode,
  onEnd,
  onClose,
}: {
  block: DprBlockRow;
  lifts: readonly DprBlockLiftRow[];
  context: DprContext;
  snapshot: DprSnapshot;
  settings: SettingsRow;
  /** The block's program, else the active one: where the PRP goal lives (issue #907). */
  program: ProgramRow | null;
  busy: boolean;
  onVolumeMode: (on: boolean) => void;
  /** Ends the block or phase (or skips the rest of a deload), after a confirm. */
  onEnd: () => void;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const unit = isRollingPhase(block) ? "phase" : "block";
  const focus = useMemo(() => lifts.map((lift) => lift.exerciseId), [lifts]);
  const tierOverrides = parseTierOverrides(settings.dprTierOverrides);
  const showTiers = showsPrpTiers(settings);
  const rotation = context.rotation;
  const showCount = showsPrpRotation(settings) && rotation?.rotating === true;
  const config = parseRotationConfig(settings.dprRotation);

  async function guard(action: () => Promise<{ ok: boolean; error?: string } | undefined>) {
    setError(null);
    try {
      const result = await action();
      if (result && !result.ok) setError(result.error ?? "Couldn't save. Try again.");
    } catch {
      setError("Couldn't save. Try again.");
    }
  }

  async function saveFocus(next: string[]) {
    if (saving || next.length === 0) return;
    setSaving(true);
    await guard(async () => {
      await updateBlockFocus(block, lifts, next, snapshot);
      return undefined;
    });
    setSaving(false);
  }

  function name(exerciseId: string): string {
    const exercise = context.exercises.get(exerciseId);
    return exercise ? exerciseDisplayName(exercise) : "Lift";
  }

  return (
    <FloatingCard labelledBy="phase-settings-title" onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          <div className="flex touch-none items-center justify-between gap-3 px-[22px] pt-5 pb-2">
            <h2
              id="phase-settings-title"
              className="text-xl leading-tight font-bold tracking-[-0.01em] capitalize"
            >
              {unit}
            </h2>
            <SheetClose onClick={close} />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3 pb-4">
            {program && (
              <Group label="Goal">
                <fieldset className={SEGMENTED_TRACK}>
                  <legend className="sr-only">PRP goal</legend>
                  {DPR_GOALS.map((goal) => {
                    const active = programDprGoal(program) === goal;
                    return (
                      <button
                        key={goal}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          void guard(async () => {
                            await setProgramGoal(program, goal);
                            return undefined;
                          })
                        }
                        className={`press ${segmentClass(active)}`}
                      >
                        {DPR_GOAL_LABELS[goal]}
                      </button>
                    );
                  })}
                </fieldset>
              </Group>
            )}

            <Group label="Push">
              <fieldset className={SEGMENTED_TRACK}>
                <legend className="sr-only">PRP push</legend>
                {DPR_PRESET_NAMES.map((preset: DprPresetName) => {
                  const active = settings.dprAggressiveness === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => void guard(() => patchSettings({ dprAggressiveness: preset }))}
                      className={`press min-w-0 truncate px-1 ${segmentClass(active)}`}
                    >
                      {PRESET_LABELS[preset]}
                    </button>
                  );
                })}
              </fieldset>
            </Group>

            <Group label="Lifts">
              <ul className={GROUP}>
                {focus.map((exerciseId, i) => {
                  const exercise = context.exercises.get(exerciseId);
                  return (
                    <li key={exerciseId} className="flex items-center pl-1">
                      <button
                        type="button"
                        aria-label={`Remove ${name(exerciseId)}`}
                        disabled={saving || focus.length <= 1}
                        onClick={() => {
                          // Its baseline and goal don't come back if it's added again.
                          if (confirm(`Remove ${name(exerciseId)} from this ${unit}?`)) {
                            void saveFocus(focus.filter((id) => id !== exerciseId));
                          }
                        }}
                        className={`${ROUND_BUTTON} text-red-600 dark:text-red-500`}
                      >
                        <CircleMinus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <div
                        className={`flex min-h-[52px] min-w-0 flex-1 items-center gap-3 pr-4 ${
                          i > 0 ? ROW_DIVIDER : ""
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate text-base">
                          <ExerciseNameButton exerciseId={exerciseId} userId={block.userId}>
                            {name(exerciseId)}
                          </ExerciseNameButton>
                        </span>
                        {showTiers && exercise && (
                          <TierSelect
                            exercise={exercise}
                            override={tierOverrides[exerciseId]}
                            onChange={(tier) =>
                              void guard(() =>
                                setTierOverride(settings.dprTierOverrides, exerciseId, tier),
                              )
                            }
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
                <li>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setPicking(true)}
                    className={`${ROW} ${ROW_DIVIDER} w-full text-base font-semibold disabled:opacity-50`}
                  >
                    <Plus className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                    Add lift
                  </button>
                </li>
              </ul>
            </Group>

            <ul className={GROUP}>
              {showCount && rotation && (
                <li className={`${ROW} gap-1!`}>
                  <span className="mr-2 min-w-0 flex-1 truncate text-base">Pushed per week</span>
                  <button
                    type="button"
                    aria-label="Fewer pushed lifts"
                    disabled={rotation.count <= 1}
                    onClick={() =>
                      void guard(() =>
                        changeRotation(
                          settings.dprRotation,
                          { count: rotation.count - 1 },
                          rotation.week,
                        ),
                      )
                    }
                    className={ROUND_BUTTON}
                  >
                    <CircleMinus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <span className="min-w-5 text-center text-base font-semibold tabular-nums">
                    {rotation.count}
                  </span>
                  <button
                    type="button"
                    aria-label="More pushed lifts"
                    disabled={
                      rotation.count >= Math.min(rotation.lifts.length, DPR_ROTATION_COUNT_MAX)
                    }
                    onClick={() =>
                      void guard(() =>
                        changeRotation(
                          settings.dprRotation,
                          { count: rotation.count + 1 },
                          rotation.week,
                        ),
                      )
                    }
                    className={ROUND_BUTTON}
                  >
                    <Plus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={config.count === null}
                    onClick={() =>
                      void guard(() =>
                        changeRotation(settings.dprRotation, { count: null }, rotation.week),
                      )
                    }
                    className={`press flex h-8 shrink-0 items-center rounded-control px-3 text-sm font-semibold ${
                      config.count === null
                        ? "bg-accent text-accent-foreground"
                        : "bg-zinc-900/[0.07] dark:bg-white/[0.12]"
                    }`}
                  >
                    Auto
                  </button>
                </li>
              )}
              <li className={`${ROW} ${showCount ? ROW_DIVIDER : ""}`}>
                <label htmlFor="grow-weekly-sets" className="min-w-0 flex-1 truncate text-base">
                  Grow weekly sets
                </label>
                <input
                  id="grow-weekly-sets"
                  type="checkbox"
                  role="switch"
                  aria-checked={context.volume !== null}
                  checked={context.volume !== null}
                  disabled={busy}
                  onChange={(event) => onVolumeMode(event.target.checked)}
                  className={SWITCH_CLASS}
                />
              </li>
              <li className={ROW_DIVIDER}>
                <Link href="/profile/settings/advanced" data-ripple className={`${ROW} text-base`}>
                  <span className="min-w-0 flex-1 truncate">Weight steps</span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-600"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </Link>
              </li>
            </ul>

            <button
              type="button"
              disabled={busy}
              onClick={onEnd}
              className="surface press min-h-[52px] py-0! text-base font-semibold text-red-600 disabled:opacity-50 dark:text-red-500"
            >
              {block.status === "deload"
                ? `Skip to next ${unit}`
                : unit === "phase"
                  ? "End phase"
                  : "End block early"}
            </button>

            {error && (
              <p className="allow-pwa-select px-2 text-xs text-red-600 dark:text-red-500">
                {error}
              </p>
            )}
          </div>

          {picking && (
            <ExercisePicker
              userId={block.userId}
              mode="replace"
              title="Add lift"
              excludeExerciseIds={new Set(focus)}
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
                await saveFocus([...focus, exerciseId]);
              }}
              onClose={() => setPicking(false)}
            />
          )}
        </div>
      )}
    </FloatingCard>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className={`${SECTION_LABEL} px-2.5 pt-1.5`}>{label}</h3>
      {children}
    </section>
  );
}

/**
 * A lift's tier (Advanced, issue #907) as the row's trailing value; the
 * native select sits invisibly on top so the system picker opens. Picking
 * the inferred tier clears the override.
 */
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
  const value = override ?? inferred;
  return (
    <span className="relative flex min-h-11 shrink-0 items-center gap-0.5 text-[15px] text-zinc-500 dark:text-zinc-400">
      {LIFT_TIER_LABELS[value]}
      <ArrowUpDown className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
      <select
        aria-label={`${exerciseDisplayName(exercise)} tier`}
        value={value}
        onChange={(event) => {
          const tier = event.target.value;
          if (isLiftTier(tier)) onChange(tier === inferred ? null : tier);
        }}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none text-base opacity-0"
      >
        {LIFT_TIERS.map((tier) => (
          <option key={tier} value={tier}>
            {LIFT_TIER_LABELS[tier]}
          </option>
        ))}
      </select>
    </span>
  );
}
