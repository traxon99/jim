"use client";

import {
  type MachineSettings,
  StackRow,
  formatWeight,
  type machineHistory,
  machineStepFor,
  stackFor,
} from "@/components/exercises/machine-stack";
import { FloatingCard } from "@/components/floating-card";
import { X } from "@/components/icons/solar";
import { NumberStepper } from "@/components/number-stepper";
import { segmentClass } from "@/components/routines/plan-nav";
import type { ExerciseRow } from "@/lib/db/schema";
import { saveMachineSteps } from "@/lib/dpr/machine-steps";
import { useGyms } from "@/lib/gyms/use-gyms";
import { useKeepScrollOnKeyboard } from "@/lib/pwa/use-keep-scroll-on-keyboard";
import {
  type LoadStep,
  type MachineStep,
  exerciseDisplayName,
  isMachineStep,
  lowestOnStep,
  weightsAtGym,
} from "@jim/core";
import { type ReactNode, useId, useMemo, useRef, useState } from "react";

interface Draft {
  start: string;
  step: string;
  /** The lightest weight was typed or corrected, so a new step leaves it alone. */
  ownStart: boolean;
}

/** A plain step's pins start one step up. */
function asPins(loadStep: LoadStep) {
  return typeof loadStep === "number" ? { start: loadStep, step: loadStep } : loadStep;
}

/** Its own component, so the scroller exists when the hook looks for it. */
function SheetScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeepScrollOnKeyboard(ref);
  return (
    <div ref={ref} className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
      {children}
    </div>
  );
}

/** Corrects a machine's lightest weight and step, one gym at a time (issue #852). */
export function MachineWeightsSheet({
  exercise,
  settings,
  history,
  initialGymId,
  onClose,
}: {
  exercise: ExerciseRow;
  settings: MachineSettings;
  history: ReturnType<typeof machineHistory>;
  initialGymId: string | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const { units } = settings;
  const gyms = useGyms();
  const [gymId, setGymId] = useState(initialGymId);
  const [drafts, setDrafts] = useState<ReadonlyMap<string | null, Draft>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Where this lift has been done, with the gym the card showed always there.
  const places = useMemo(() => {
    const seen = new Set(history.map((entry) => entry.gymId));
    const named = (gyms ?? [])
      .filter((gym) => seen.has(gym.id) || gym.id === initialGymId)
      .map((gym): { id: string | null; name: string } => ({ id: gym.id, name: gym.name }));
    return seen.has(null) || initialGymId === null
      ? [...named, { id: null, name: "No gym" }]
      : named;
  }, [gyms, history, initialGymId]);

  const draftFor = (id: string | null): Draft => {
    const draft = drafts.get(id);
    if (draft) return draft;
    const found = machineStepFor(exercise, settings, history, id);
    const pins = asPins(found.loadStep);
    return {
      start: formatWeight(pins.start),
      step: formatWeight(pins.step),
      ownStart: found.source === "corrected",
    };
  };
  const draft = draftFor(gymId);

  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    const step = Number(next.step);
    if (patch.step !== undefined && !next.ownStart && step > 0) {
      const heaviest = Math.max(0, ...weightsAtGym(history, exercise.id, gymId));
      next.start = formatWeight(heaviest > 0 ? lowestOnStep(heaviest, step) : step);
    }
    setDrafts(new Map(drafts).set(gymId, next));
  }

  const toStep = (value: Draft): MachineStep | null => {
    if (value.start.trim() === "") return null;
    const step = { start: Number(value.start), step: Number(value.step), units };
    return isMachineStep(step) ? step : null;
  };
  const current = toStep(draft);
  const valid = [...drafts.values()].every((value) => toStep(value) !== null);

  async function save(close: () => void) {
    if (savingRef.current) return;
    const changes = new Map<string | null, MachineStep | null>();
    for (const [id, value] of drafts) {
      const step = toStep(value);
      if (!step) return;
      // Back to what Jim works out on its own: nothing to keep.
      const auto = asPins(machineStepFor(exercise, settings, history, id, false).loadStep);
      changes.set(id, auto.start === step.start && auto.step === step.step ? null : step);
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await saveMachineSteps(exercise.id, changes);
      if (result.ok) close();
      else setError(result.error);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <FloatingCard labelledBy={titleId} onClose={onClose} anchor="bottom">
      {(close) => (
        <SheetScroller>
          <div className="flex items-start justify-between gap-3 pl-1">
            <div className="min-w-0">
              <h2 id={titleId} className="text-2xl leading-tight font-bold tracking-[-0.025em]">
                Weights
              </h2>
              <p className="truncate text-[15px] text-zinc-500 dark:text-zinc-400">
                {exerciseDisplayName(exercise)}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={close}
              className="press -m-[5px] flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            >
              <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12] dark:text-zinc-400">
                <X className="h-[17px] w-[17px]" aria-hidden="true" />
              </span>
            </button>
          </div>

          {places.length > 1 && (
            <fieldset className="flex shrink-0 gap-0.5 overflow-x-auto rounded-seg bg-zinc-900/[0.07] p-1 dark:bg-white/[0.12]">
              <legend className="sr-only">Gym</legend>
              {places.map((place) => (
                <button
                  key={place.id ?? "none"}
                  type="button"
                  aria-pressed={place.id === gymId}
                  onClick={() => setGymId(place.id)}
                  className={`min-w-fit flex-1 px-3 whitespace-nowrap ${segmentClass(place.id === gymId)}`}
                >
                  {place.name}
                </button>
              ))}
            </fieldset>
          )}

          <div className="grid shrink-0 grid-cols-1 gap-2">
            <NumberStepper
              label="Lightest"
              value={draft.start}
              onChange={(start) => change({ start, ownStart: true })}
              onCommit={() => {}}
              step={units === "kg" ? 1.25 : 2.5}
              decimal
              unit={units}
            />
            <NumberStepper
              label="Step"
              value={draft.step}
              onChange={(step) => change({ step })}
              onCommit={() => {}}
              step={units === "kg" ? 1.25 : 2.5}
              min={units === "kg" ? 1.25 : 2.5}
              decimal
              unit={units}
            />
          </div>

          <div className="min-h-12 shrink-0">
            {current && (
              <StackRow weights={stackFor(current, history, exercise.id, gymId)} units={units} />
            )}
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => void save(close)}
            disabled={saving || !valid}
            className="press flex min-h-14 shrink-0 items-center justify-center rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
          >
            Done
          </button>
        </SheetScroller>
      )}
    </FloatingCard>
  );
}
