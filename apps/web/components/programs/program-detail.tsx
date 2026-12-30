"use client";

import { LoadingText } from "@/components/loading-text";
import { BackLink, PAGE_BODY, PageHeader } from "@/components/page-header";
import { SETTINGS_GROUP } from "@/components/profile/settings-rows";
import { TempoRow } from "@/components/routines/tempo-row";
import { ShareLinkButton } from "@/components/sharing/share-link-button";
import { mutate } from "@/lib/db/mutate";
import { type ProgramRow, db } from "@/lib/db/schema";
import { pairWarmup } from "@/lib/programs/pair-warmup";
import { programDayRows } from "@/lib/programs/program-day-rows";
import { patchProgram, saveSchedule, setProgramMode } from "@/lib/programs/schedule";
import { setActiveProgram } from "@/lib/programs/set-active";
import { useNextWorkout } from "@/lib/programs/use-next-workout";
import { type ProgramProgressData, useProgramProgress } from "@/lib/programs/use-program-progress";
import { weekdaysFrom } from "@/lib/programs/weekdays";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS, showsTempo } from "@/lib/settings";
import { buildProgramSnapshot } from "@/lib/sharing/local";
import { getDeviceId } from "@/lib/sync/engine";
import { useAutosaveText } from "@/lib/use-autosave-text";
import {
  formatProgramWeek,
  programCycle,
  programDprGoal,
  programEndDate,
  programWeekProgress,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  GoalRow,
  ModePicker,
  PROGRAM_NAME_INPUT,
  PROGRAM_NOTES_INPUT,
  WeeksPicker,
} from "./program-fields";
import { ProgramLifts } from "./program-progress";
import { ScheduleEditor } from "./schedule-editor";

const SAVE_ERROR = "Couldn't save. Try again.";

/** A program: how it's going, its schedule and its settings, all edited in place (#1023). */
export function ProgramDetail({ id, userId }: { id: string; userId: string }) {
  const program = useLiveQuery(async () => (await db.programs.get(id)) ?? null, [id]);

  if (program === undefined) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <LoadingText />
      </main>
    );
  }
  if (program === null || program.deletedAt) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h1 className="text-xl font-semibold">Program not found</h1>
        <BackLink href="/routines" label="Plan" />
      </main>
    );
  }
  return <ProgramEditor key={program.id} program={program} userId={userId} />;
}

function ProgramEditor({ program, userId }: { program: ProgramRow; userId: string }) {
  const router = useRouter();
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const rows = useLiveQuery(
    () => db.programRoutines.where("programId").equals(program.id).toArray(),
    [program.id],
  );
  const items = useMemo(() => (rows ?? []).filter((row) => !row.deletedAt), [rows]);
  const routineIds = useMemo(
    () => [...new Set(items.flatMap((item) => (item.routineId ? [item.routineId] : [])))],
    [items],
  );
  const suggestion = useNextWorkout(program.id);
  const sessions = useLiveQuery(() => db.sessions.toArray(), []);
  const today = useToday();
  const progress = useProgramProgress(routineIds, program.activatedAt ?? program.createdAt);
  const [error, setError] = useState<string | null>(null);

  const name = useAutosaveText(program.name, async (text) => {
    if (text) await patchProgram(program.id, { name: text });
  });
  const notes = useAutosaveText(program.notes ?? "", (text) =>
    patchProgram(program.id, { notes: text || null }),
  );

  async function guard(action: () => Promise<void>) {
    try {
      await action();
      setError(null);
    } catch {
      setError(SAVE_ERROR);
    }
  }

  // Where today is in the cycle, only for the program being followed.
  const cycle =
    suggestion && program.isActive
      ? programCycle({
          mode: program.mode,
          items: suggestion.items,
          next: suggestion.next,
          now: today,
          weekdayOrder: weekdaysFrom(settings.weekStart),
        })
      : null;
  const weekRows =
    cycle && program.mode === "weekly"
      ? programDayRows({ cycle, mode: "weekly", today, sessions: sessions ?? [] })
      : [];
  const steps = [...(suggestion?.items ?? [])]
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.position - b.position);

  async function handleDelete() {
    if (!confirm(`Delete "${program.name}"? Its routines and past workouts are unaffected.`)) {
      return;
    }
    await guard(async () => {
      const deviceId = await getDeviceId();
      const now = new Date();
      await saveSchedule(program, () => []);
      await mutate("programs", {
        ...program,
        isActive: false,
        deletedAt: now,
        updatedAt: now,
        deviceId,
      });
      router.replace("/routines");
    });
  }

  return (
    <main className="flex flex-1 flex-col">
      <PageHeader
        back={{ href: "/routines", label: "Plan" }}
        actions={
          <ShareLinkButton title={program.name} build={() => buildProgramSnapshot(program.id)} />
        }
      />
      <h1 className="sr-only">{program.name}</h1>
      <div className={PAGE_BODY}>
        <input
          type="text"
          aria-label="Program name"
          autoComplete="off"
          enterKeyHint="done"
          value={name.value}
          onChange={(event) => name.onChange(event.target.value)}
          onFocus={name.onFocus}
          // A blank name isn't saved; leaving it blank puts the last one back.
          onBlur={() => name.onBlur(!name.value.trim())}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className={PROGRAM_NAME_INPUT}
        />

        <StatusCard
          program={program}
          today={today}
          tint={suggestion?.routine?.iconColor ?? "indigo"}
          progress={progress}
          week={
            weekRows.length > 0
              ? {
                  done: weekRows.filter((row) => row.done).length,
                  total: weekRows.filter((row) => row.day.routineIds.length > 0).length,
                }
              : null
          }
          onFollow={() => void guard(() => setActiveProgram(program.id))}
          onStop={() => {
            // Following it again starts at week 1, so a stray tap can't stop it.
            if (confirm(`Stop following ${program.name}? Its weeks start over next time.`)) {
              void guard(() => setActiveProgram(null));
            }
          }}
        />

        {(error || name.error || notes.error) && (
          <p role="alert" className="allow-pwa-select px-1 text-sm text-red-600 dark:text-red-500">
            {error ?? SAVE_ERROR}
          </p>
        )}

        <div className="flex flex-col gap-3">
          <ModePicker
            value={program.mode}
            onChange={(mode) => void guard(() => setProgramMode(program, mode))}
          />
          {rows && (
            <ScheduleEditor
              userId={userId}
              mode={program.mode}
              items={items}
              onEdit={(edit) => saveSchedule(program, edit)}
              onWarmupChange={async (routine, choice) => {
                await pairWarmup(userId, routine, choice);
              }}
              progress={
                cycle
                  ? {
                      today: today.getDay(),
                      done: new Set(
                        weekRows.flatMap((row) =>
                          row.done && row.day.weekday !== null ? [row.day.weekday] : [],
                        ),
                      ),
                      nextItemId: steps[cycle.todayIndex]?.id,
                    }
                  : undefined
              }
            />
          )}
        </div>

        <WeeksPicker
          value={program.durationWeeks}
          onChange={(durationWeeks) =>
            void guard(() => patchProgram(program.id, { durationWeeks }))
          }
        />

        <div className={SETTINGS_GROUP}>
          {settings.dprEnabled && (
            <GoalRow
              value={programDprGoal(program)}
              onChange={(dprGoal) => void guard(() => patchProgram(program.id, { dprGoal }))}
            />
          )}
          {showsTempo(settings) && (
            <TempoRow title={program.name} routineIds={routineIds} showRoutineNames grouped />
          )}
          <div className="px-4 py-3">
            <textarea
              aria-label="Notes"
              placeholder="Notes"
              rows={2}
              value={notes.value}
              onChange={(event) => notes.onChange(event.target.value)}
              onFocus={notes.onFocus}
              onBlur={() => notes.onBlur()}
              className={PROGRAM_NOTES_INPUT}
            />
          </div>
        </div>

        {progress && <ProgramLifts userId={userId} data={progress} />}

        <div className={SETTINGS_GROUP}>
          <button
            type="button"
            onClick={() => void handleDelete()}
            className="min-h-12 px-4 text-base text-red-600 dark:text-red-500"
          >
            Delete program
          </button>
        </div>
      </div>
    </main>
  );
}

const STATUS_BUTTON =
  "press flex min-h-11 shrink-0 items-center rounded-control bg-zinc-900/[0.06] px-3.5 text-sm font-semibold dark:bg-white/10";

/** Whether it's the current program, which week it's in, and what's been done in it. */
function StatusCard({
  program,
  today,
  tint,
  progress,
  week,
  onFollow,
  onStop,
}: {
  program: ProgramRow;
  today: Date;
  tint: string;
  progress: ProgramProgressData | undefined;
  /** This week's scheduled days, for a weekly program being followed. */
  week: { done: number; total: number } | null;
  onFollow: () => void;
  onStop: () => void;
}) {
  const weekProgress = program.isActive ? programWeekProgress(program, today) : null;
  const ends = weekProgress && !weekProgress.finished ? programEndDate(program) : null;
  const workouts = progress?.progress.workoutCount ?? 0;
  const stats = [
    ...(week && week.total > 0
      ? [{ label: "This week", value: `${week.done}/${week.total}` }]
      : []),
    ...(program.isActive || workouts > 0
      ? [
          { label: workouts === 1 ? "Workout" : "Workouts", value: workouts },
          { label: progress?.prCount === 1 ? "PR" : "PRs", value: progress?.prCount ?? 0 },
        ]
      : []),
  ];

  return (
    <section
      aria-label="Progress"
      data-tint={program.isActive ? tint : undefined}
      className={`surface flex flex-col gap-3 p-4 ${program.isActive ? "tinted-card" : ""}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-zinc-600 dark:text-zinc-300">
            {program.isActive ? "Following" : "Not current"}
          </p>
          {weekProgress && (
            <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">
              {formatProgramWeek(weekProgress)}
              {ends &&
                ` · ends ${ends.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={program.isActive ? onStop : onFollow}
          className={STATUS_BUTTON}
        >
          {program.isActive ? "Stop" : "Make current program"}
        </button>
      </div>

      {weekProgress && !weekProgress.finished && (
        <div
          aria-hidden="true"
          className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${weekProgress.total}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: weekProgress.total }, (_, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per week, fixed order
              key={index}
              className={`h-1.5 rounded-full ${
                index < weekProgress.week ? "bg-accent" : "bg-zinc-900/10 dark:bg-white/15"
              } ${index === weekProgress.week - 1 ? "opacity-60" : ""}`}
            />
          ))}
        </div>
      )}

      {stats.length > 0 && (
        <dl className="flex gap-6">
          {stats.map(({ label, value }) => (
            <div key={label} className="flex min-w-0 flex-col-reverse">
              <dt className="text-xs font-medium text-zinc-500 dark:text-zinc-500">{label}</dt>
              <dd className="text-[22px] leading-tight font-bold tracking-[-0.01em] tabular-nums">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
