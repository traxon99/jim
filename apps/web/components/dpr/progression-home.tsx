"use client";

import { SlidersHorizontal } from "@/components/icons/solar";
import { LoadingText } from "@/components/loading-text";
import { FLOATING_BUTTON, PAGE_BODY, PageHeader } from "@/components/page-header";
import { SHELL_SCROLLER_ATTRIBUTE } from "@/components/shell-scroller";
import { db } from "@/lib/db/schema";
import {
  completeBlock,
  currentBlock,
  endBlockNow,
  lastCompletedBlock,
  liveBlockLifts,
  setBlockVolumeMode,
  startDeloadWeek,
} from "@/lib/dpr/block";
import { buildDprContext, liftGoal } from "@/lib/dpr/calls";
import { defaultRepRange, loadDprSnapshot } from "@/lib/dpr/data";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS, patchSettings } from "@/lib/settings";
import {
  blockEffectiveEnd,
  blockHasEnded,
  blockRecapSummary,
  isRollingPhase,
  liftRecap,
  nextBlockBaselines,
  phaseForecastDate,
  programExerciseIds,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useSearchParams } from "next/navigation";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { BlockRecap } from "./block-recap";
import { PhaseSettingsSheet } from "./phase-settings-sheet";
import { PrpLiftDetail } from "./prp-lift-detail";
import { buildLiftView } from "./prp-lift-view";
import { PrpForecastCard, PrpLiftRows, PrpSummaryCard } from "./prp-overview";
import { SetupWizard } from "./setup-wizard";
import { VolumePlan } from "./volume-plan";

function shellScroller(): Element | null {
  return document.querySelector(`[${SHELL_SCROLLER_ATTRIBUTE}]`);
}

function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * DPR's home (issues #211, #214, #215): the setup wizard until a block is
 * running; then the block's progress; at its end the recap, an optional
 * deload week, and the next block. While a block runs (issue #980) it leads
 * with a summary card and one row per lift; a row opens that lift's screen in
 * place (`?lift=`, switched with pushState so it needs no server round
 * trip), and the block's settings live in a sheet behind the sliders button.
 */
export function ProgressionHome({ userId }: { userId: string }) {
  const cached = useLiveQuery(() => db.settings.get("me"), []);
  const settings = cached ?? DEFAULT_SETTINGS;
  const blocks = useLiveQuery(() => db.dprBlocks.toArray(), []);
  const lifts = useLiveQuery(() => db.dprBlockLifts.toArray(), []);
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const programs = useLiveQuery(() => db.programs.toArray(), []);
  const programRoutines = useLiveQuery(() => db.programRoutines.toArray(), []);
  const routineExercises = useLiveQuery(() => db.routineExercises.toArray(), []);
  const injuries = useLiveQuery(() => db.injuries.toArray(), []);
  const preferences = useLiveQuery(() => db.exercisePreferences.toArray(), []);
  const snapshot = useLiveQuery(
    () => loadDprSnapshot(db, defaultRepRange(settings)),
    [settings.dprDefaultRepLow, settings.dprDefaultRepHigh],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openLiftId = useSearchParams().get("lift");
  // Whether this page pushed the open lift's entry, so Back can pop it.
  const pushedLift = useRef(false);
  const overviewScroll = useRef(0);
  // Refreshed on a new day, so a block that ended overnight shows its recap (#523).
  const now = useToday();

  const loading =
    !blocks ||
    !lifts ||
    !exercises ||
    !programs ||
    !programRoutines ||
    !routineExercises ||
    !snapshot;
  const block = blocks ? currentBlock(blocks) : null;
  const activeProgram = programs?.find((program) => program.isActive && !program.deletedAt) ?? null;
  // PRP offers every lift in the program with a recorded weight (issue #889):
  // the block's own program while one runs, else the active one.
  const blockProgram = block?.programId
    ? programs?.find((program) => program.id === block.programId && !program.deletedAt)
    : undefined;
  const programId = blockProgram?.id ?? activeProgram?.id ?? null;
  const programLiftIds = useMemo(
    () =>
      programId && programRoutines && routineExercises
        ? programExerciseIds(programId, programRoutines, routineExercises)
        : [],
    [programId, programRoutines, routineExercises],
  );

  // The page shows the block even with DPR switched off, so it can offer to
  // turn it back on.
  const context = useMemo(
    () =>
      blocks && lifts && exercises && snapshot
        ? buildDprContext({
            settings: { ...settings, dprEnabled: true },
            blocks,
            lifts,
            exercises,
            snapshot,
            injuries,
            programs,
            preferences,
            now,
          })
        : null,
    [settings, blocks, lifts, exercises, snapshot, injuries, programs, preferences, now],
  );
  const blockLifts = useMemo(
    () => (block && lifts ? liveBlockLifts(lifts, block.id) : []),
    [block, lifts],
  );
  const liftIds = blockLifts.map((lift) => lift.exerciseId);
  const views = useMemo(
    () => (context ? blockLifts.map((lift) => buildLiftView(context, lift)) : []),
    [context, blockLifts],
  );
  const openView = openLiftId
    ? (views.find((view) => view.lift.exerciseId === openLiftId) ?? null)
    : null;

  const blockEnded =
    block && snapshot
      ? blockHasEnded(block, snapshot, liftIds, now) ||
        (block.status === "deload" && now >= block.endsAt)
      : false;

  // Back on the overview returns to where the list was.
  useEffect(() => {
    if (openLiftId) return;
    const top = overviewScroll.current;
    if (top > 0) shellScroller()?.scrollTo({ top });
  }, [openLiftId]);

  function openLift(exerciseId: string, event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    overviewScroll.current = shellScroller()?.scrollTop ?? 0;
    pushedLift.current = true;
    window.history.pushState(null, "", `/progression?lift=${encodeURIComponent(exerciseId)}`);
    shellScroller()?.scrollTo({ top: 0 });
  }

  function closeLift(event: MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    if (pushedLift.current) {
      pushedLift.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", "/progression");
    }
  }

  // Prefill for the next block: the last finished block's lifts, at their
  // final e1RMs.
  const prefill = useMemo(() => {
    if (!blocks || !lifts || !snapshot || block) return null;
    const previous = lastCompletedBlock(blocks);
    if (!previous) return null;
    const previousLifts = liveBlockLifts(lifts, previous.id);
    const recaps = previousLifts.map((lift) =>
      liftRecap(snapshot, lift.exerciseId, previous, liftGoal(lift, previous), previous.endsAt),
    );
    return {
      focus: previousLifts.map((lift) => lift.exerciseId),
      baselines: nextBlockBaselines(recaps),
    };
  }, [blocks, lifts, snapshot, block]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    const result = await patchSettings({ dprEnabled: true });
    if (!result.ok) setError(result.error);
  }

  function renderBlock() {
    if (!block || !snapshot || !context) return null;
    const effectiveEnd = blockEffectiveEnd(block, snapshot, liftIds, now);
    // A rolling phase (issue #917) runs until it's ended here.
    const unit = isRollingPhase(block) ? "phase" : "block";

    if (blockHasEnded(block, snapshot, liftIds, now)) {
      const recaps = blockLifts.map((lift) =>
        liftRecap(snapshot, lift.exerciseId, block, liftGoal(lift, block), effectiveEnd),
      );
      return (
        <BlockRecap
          block={block}
          recaps={recaps}
          summary={blockRecapSummary(recaps)}
          exercises={context.exercises}
          units={settings.units}
          busy={busy}
          onDeload={() => void run(() => startDeloadWeek(block))}
          onNextBlock={() => void run(() => completeBlock(block))}
        />
      );
    }

    if (block.status === "deload" && now >= block.endsAt) {
      return (
        <section className="surface flex flex-col gap-2 p-4">
          <h2 className="text-base font-semibold">Deload week done</h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Ready for the next {unit}? Your lifts carry over, starting from where this {unit} ended.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => completeBlock(block))}
            className="min-h-11 rounded-control bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            Start next {unit}
          </button>
        </section>
      );
    }

    const phase = isRollingPhase(block);
    const nextDeload = phaseForecastDate(context.deload, now);
    return (
      <>
        <PrpSummaryCard
          block={block}
          effectiveEnd={effectiveEnd}
          now={now}
          deload={context.deload}
          deloadWeek={context.deload.current !== null}
          nextDeload={nextDeload}
          views={views}
        />
        <PrpLiftRows views={views} units={settings.units} onOpen={openLift} />
        <PrpForecastCard
          views={views}
          units={settings.units}
          endsAt={phase ? nextDeload : effectiveEnd}
          forecast={phase}
        />
        {context.volume && <VolumePlan context={context} />}
        {settingsOpen && snapshot && (
          <PhaseSettingsSheet
            block={block}
            lifts={blockLifts}
            context={context}
            snapshot={snapshot}
            settings={settings}
            program={blockProgram ?? activeProgram}
            busy={busy}
            onVolumeMode={(on) => void run(() => setBlockVolumeMode(block, on))}
            onEnd={() => {
              if (block.status === "deload") {
                // As "End block early" asks first, so does this (#520).
                if (confirm(`Skip the rest of the deload and start the next ${unit}?`)) {
                  setSettingsOpen(false);
                  void run(() => completeBlock(block));
                }
              } else if (confirm(`End this ${unit} now and see the recap?`)) {
                setSettingsOpen(false);
                void run(() => endBlockNow(block));
              }
            }}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <main className="flex flex-1 flex-col">
      {openView && context ? (
        <PageHeader back={{ href: "/progression", label: "Progression", onClick: closeLift }} />
      ) : (
        <PageHeader
          title="Progression"
          back={{ href: "/workout", label: "Lift" }}
          actions={
            !loading && block && context && !blockEnded ? (
              <button
                type="button"
                aria-label="Phase settings"
                onClick={() => setSettingsOpen(true)}
                className={FLOATING_BUTTON}
              >
                <SlidersHorizontal className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : undefined
          }
        />
      )}
      <div className={PAGE_BODY}>
        {loading && <LoadingText />}

        {!loading && openView && context && <PrpLiftDetail context={context} view={openView} />}

        {!loading && !openView && block && !settings.dprEnabled && (
          <div className="surface flex flex-col gap-2 p-4">
            <p className="text-sm">
              PRP is off. Your block and lifts are saved — turn it back on to pick up where you left
              off.
            </p>
            <button
              type="button"
              onClick={() => void enable()}
              className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              Turn on
            </button>
          </div>
        )}

        {!loading && !openView && block && renderBlock()}

        {!loading && !block && (
          <SetupWizard
            userId={userId}
            settings={settings}
            exercises={exercises}
            snapshot={snapshot}
            activeProgram={activeProgram}
            programLiftIds={programLiftIds}
            prefill={prefill}
          />
        )}

        {error && (
          <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{error}</p>
        )}
      </div>
    </main>
  );
}
