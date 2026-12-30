"use client";

import { BodyMap } from "@/components/exercises/body-map";
import { ChevronDown, ChevronRight } from "@/components/icons/solar";
import { LoadingText } from "@/components/loading-text";
import { SECTION_LABEL } from "@/components/page-header";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { db } from "@/lib/db/schema";
import { buildMuscleVolumeSets } from "@/lib/history/muscle-volume-data";
import { formatCompact } from "@/lib/home/stats";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS, showsMuscleDetail } from "@/lib/settings";
import {
  type TrainingGoal,
  type VolumeTreeRow,
  WEEKLY_SET_TARGETS,
  type WeeklyMuscleVolume,
  type WeeklySetRange,
  type WeeklySetStatus,
  detailSurfaceValues,
  heatmapShading,
  startOfWeek,
  volumeTreeRows,
  weeklySetStatus,
  weeklyVolumeByMuscle,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { Fragment, useEffect, useMemo, useState } from "react";

const WEEKS_SHOWN = 6;

export type Metric = "sets" | "volume";

export const METRICS: { value: Metric; label: string }[] = [
  { value: "sets", label: "Sets" },
  { value: "volume", label: "Volume" },
];

export const GOALS: { value: TrainingGoal; label: string }[] = [
  { value: "strength", label: "Strength" },
  { value: "hypertrophy", label: "Hypertrophy" },
];

/** The goal is a per-device view preference, so it lives in localStorage. */
const GOAL_STORAGE_KEY = "jim:volume-goal";

/** Which groups are open in Muscle detail (issue #876), also per device. */
const OPEN_GROUPS_STORAGE_KEY = "jim:volume-open-groups";

export function readOpenGroups(): Set<string> {
  try {
    const stored = JSON.parse(window.localStorage.getItem(OPEN_GROUPS_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function writeOpenGroups(open: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(OPEN_GROUPS_STORAGE_KEY, JSON.stringify([...open]));
  } catch {
    // Private mode etc.: open groups still hold for this page life.
  }
}

/** Muscle detail for one week's bars: its tree counts and which groups are open. */
export interface WeekDetail {
  week: WeeklyMuscleVolume;
  open: ReadonlySet<string>;
  onToggle: (group: string) => void;
}

/** A group's muscles (and their heads, flattened one level in), for the metric shown. */
function detailRows(
  detail: WeekDetail,
  group: string,
  metric: Metric,
): { row: VolumeTreeRow; depth: 1 | 2 }[] {
  const value = (row: VolumeTreeRow) => (metric === "sets" ? row.sets : row.volume);
  const byValue = (a: VolumeTreeRow, b: VolumeTreeRow) =>
    a.id === "other" ? 1 : b.id === "other" ? -1 : value(b) - value(a);
  const result: { row: VolumeTreeRow; depth: 1 | 2 }[] = [];
  for (const row of volumeTreeRows(detail.week, group, 2).sort(byValue)) {
    if (value(row) <= 0) continue;
    result.push({ row, depth: 1 });
    for (const head of [...(row.children ?? [])].sort(byValue)) {
      if (value(head) > 0) result.push({ row: head, depth: 2 });
    }
  }
  return result;
}

export function readStoredGoal(): TrainingGoal {
  try {
    return window.localStorage.getItem(GOAL_STORAGE_KEY) === "strength"
      ? "strength"
      : "hypertrophy";
  } catch {
    return "hypertrophy";
  }
}

export function writeStoredGoal(goal: TrainingGoal): void {
  try {
    window.localStorage.setItem(GOAL_STORAGE_KEY, goal);
  } catch {
    // Safari private mode etc. — the choice still holds for this page life.
  }
}

const STATUS_BAR: Record<WeeklySetStatus, string> = {
  under: "bg-amber-500 dark:bg-amber-400",
  within: "bg-emerald-500 dark:bg-emerald-400",
  over: "bg-sky-500 dark:bg-sky-400",
};

export const STATUS_TEXT: Record<WeeklySetStatus, string> = {
  under: "text-amber-600 dark:text-amber-400",
  within: "text-emerald-600 dark:text-emerald-400",
  over: "text-sky-600 dark:text-sky-400",
};

const STATUS_LABEL: Record<WeeklySetStatus, string> = {
  under: "below range",
  within: "in range",
  over: "above range",
};

export function valuesFor(week: WeeklyMuscleVolume, metric: Metric) {
  return metric === "sets" ? week.setsByMuscle : week.volumeByMuscle;
}

/**
 * A week's rows. In sets mode, a muscle trained in any week shown but not
 * this one still gets a 0 row, so a muscle that's been skipped shows up as
 * under its target instead of silently disappearing (issue #395).
 */
export function rowsFor(
  week: WeeklyMuscleVolume,
  metric: Metric,
  trainedMuscles: readonly string[],
): [string, number][] {
  const values = { ...valuesFor(week, metric) };
  if (metric === "sets") {
    for (const muscle of trainedMuscles) values[muscle] ??= 0;
  }
  return Object.entries(values).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Half sets come from secondary muscles; show "4.5", not "4.50". */
export function formatValue(value: number, metric: Metric, units: string): string {
  if (metric === "sets") return String(Math.round(value * 2) / 2);
  return `${Math.round(value).toLocaleString()} ${units}`;
}

/**
 * One week's bars, scaled to `max` — the largest value across every week
 * shown (issue #332) — so a muscle's bar can be compared week to week
 * instead of each week's leader always filling the row.
 */
export function WeekVolumeBars({
  entries,
  metric,
  max,
  units,
  goal,
  detail,
}: {
  entries: readonly [string, number][];
  metric: Metric;
  max: number;
  units: string;
  goal: TrainingGoal;
  /** Muscle detail (issue #876): groups open into their muscles and heads. */
  detail?: WeekDetail;
}) {
  if (entries.length === 0) {
    return <p className="text-sm text-zinc-500 dark:text-zinc-500">No sets logged this week.</p>;
  }

  const range = metric === "sets" ? WEEKLY_SET_TARGETS[goal] : null;
  const percent = (value: number) => (max > 0 ? Math.min(100, (value / max) * 100) : 0);

  return (
    <ul className={`flex flex-col ${detail ? "" : "gap-1.5"}`}>
      {entries.map(([muscle, value]) => {
        const status = range ? weeklySetStatus(value, goal) : null;
        const children = detail ? detailRows(detail, muscle, metric) : [];
        const open = children.length > 0 && detail?.open.has(muscle) === true;
        const bar = (
          <>
            <div className="relative h-2 min-w-0 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
              {range && (
                // The goal's target range, drawn as a band on the track.
                <div
                  aria-hidden="true"
                  className="absolute inset-y-0 rounded-full bg-emerald-500/20 dark:bg-emerald-400/20"
                  style={{
                    left: `${percent(range.min)}%`,
                    width: `${percent(range.max) - percent(range.min)}%`,
                  }}
                />
              )}
              <div
                className={`relative h-2 rounded-full ${status ? STATUS_BAR[status] : "bg-accent"}`}
                style={{ width: `${percent(value)}%` }}
              />
            </div>
            <span
              className={`w-16 shrink-0 text-right text-xs tabular-nums ${
                status ? STATUS_TEXT[status] : "text-zinc-500 dark:text-zinc-500"
              }`}
            >
              {formatValue(value, metric, units)}
              {status && <span className="sr-only">, {STATUS_LABEL[status]}</span>}
            </span>
          </>
        );
        if (!detail) {
          return (
            <li key={muscle} className="flex min-w-0 items-center gap-2">
              <span className="w-24 shrink-0 truncate text-xs capitalize text-zinc-600 dark:text-zinc-400">
                {muscle}
              </span>
              {bar}
            </li>
          );
        }
        return (
          <li key={muscle} className="flex min-w-0 flex-col">
            {children.length > 0 ? (
              <button
                type="button"
                aria-expanded={open}
                onClick={() => detail.onToggle(muscle)}
                className="-mx-2 flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-left active:bg-zinc-100 dark:active:bg-zinc-900"
              >
                <span className="flex w-32 shrink-0 items-center gap-0.5 text-xs capitalize text-zinc-700 dark:text-zinc-300">
                  <span className="truncate">{muscle}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-200 ease-in-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
                  />
                </span>
                {bar}
              </button>
            ) : (
              <div className="flex min-h-11 min-w-0 items-center gap-2">
                <span className="w-32 shrink-0 truncate text-xs capitalize text-zinc-600 dark:text-zinc-400">
                  {muscle}
                </span>
                {bar}
              </div>
            )}
            {open && (
              <ul className="page-fade flex flex-col gap-1.5 pb-2">
                {children.map(({ row, depth }) => {
                  const childValue = metric === "sets" ? row.sets : row.volume;
                  return (
                    <li
                      key={`${depth}-${row.id}-${row.label}`}
                      className="flex min-w-0 items-center gap-2"
                    >
                      <span
                        className={`w-32 shrink-0 truncate text-xs ${
                          row.id === "other"
                            ? "text-zinc-400 dark:text-zinc-600"
                            : "text-zinc-500 dark:text-zinc-500"
                        } ${depth === 2 ? "pl-5" : "pl-2.5"}`}
                      >
                        {row.label}
                      </span>
                      <div className="relative h-1.5 min-w-0 flex-1 rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          className="h-1.5 rounded-full bg-zinc-400 dark:bg-zinc-500"
                          style={{ width: `${percent(childValue)}%` }}
                        />
                      </div>
                      <span className="w-16 shrink-0 text-right text-xs tabular-nums text-zinc-500 dark:text-zinc-500">
                        {formatValue(childValue, metric, units)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "4 in range · 3 below · 1 above", counting only statuses that occur. */
export function StatusSummary({
  entries,
  goal,
}: {
  entries: readonly [string, number][];
  goal: TrainingGoal;
}) {
  const counts: Record<WeeklySetStatus, number> = { under: 0, within: 0, over: 0 };
  for (const [, value] of entries) counts[weeklySetStatus(value, goal)] += 1;
  const parts = (
    [
      ["within", "in range"],
      ["under", "below"],
      ["over", "above"],
    ] as const
  ).filter(([status]) => counts[status] > 0);

  return (
    <p className="flex flex-wrap gap-x-2 text-xs">
      {parts.map(([status, label], index) => (
        <span key={status} className={STATUS_TEXT[status]}>
          {index > 0 && <span className="text-zinc-400 dark:text-zinc-600">· </span>}
          {counts[status]} {label}
        </span>
      ))}
    </p>
  );
}

export function formatRange(range: WeeklySetRange): string {
  return `${range.min}–${range.max}`;
}

const TWO_SEGMENTS = SEGMENTED_TRACK.replace("grid-cols-3", "grid-cols-2");

/**
 * A week column of the Sets per week grid: "This" for the current week, the
 * month and day where the month changes (and on the first column), else the day.
 */
function weekLabel(weekStart: Date, previous: Date | undefined, current: boolean): string {
  if (current) return "This";
  if (previous && previous.getMonth() === weekStart.getMonth()) return String(weekStart.getDate());
  return weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const CELL_TINT: Record<WeeklySetStatus, string> = {
  under: "bg-amber-500/25 dark:bg-amber-400/25",
  within: "bg-emerald-500/20 dark:bg-emerald-400/20",
  over: "bg-sky-500/20 dark:bg-sky-400/20",
};

/**
 * Sets (or volume) per muscle for the last six calendar weeks as one grid
 * (#982): a row per muscle, a column per week, each cell colored below / in /
 * above the goal's range. A week with no sets keeps its column.
 */
function WeeksGrid({
  weeks,
  metric,
  goal,
  muscles,
  currentWeekStart,
  units,
}: {
  weeks: readonly { weekStart: Date; week: WeeklyMuscleVolume | undefined }[];
  metric: Metric;
  goal: TrainingGoal;
  muscles: readonly string[];
  currentWeekStart: number;
  units: string;
}) {
  const max = Math.max(
    0,
    ...weeks.flatMap(({ week }) => (week ? Object.values(valuesFor(week, metric)) : [])),
  );
  return (
    <div
      className="grid items-center gap-x-1.5 gap-y-1"
      style={{ gridTemplateColumns: `5.5rem repeat(${weeks.length}, minmax(0, 1fr))` }}
    >
      <span />
      {weeks.map(({ weekStart }, index) => {
        const current = weekStart.getTime() === currentWeekStart;
        return (
          <span
            key={weekStart.getTime()}
            className={`whitespace-nowrap pb-1 text-center text-[11px] font-semibold ${
              current ? "text-zinc-950 dark:text-zinc-50" : "text-zinc-500"
            }`}
          >
            {weekLabel(weekStart, weeks[index - 1]?.weekStart, current)}
          </span>
        );
      })}
      {muscles.map((muscle) => (
        <Fragment key={muscle}>
          <span className="truncate text-sm font-medium capitalize">{muscle}</span>
          {weeks.map(({ weekStart, week }) => {
            const value = week ? (valuesFor(week, metric)[muscle] ?? 0) : 0;
            const key = `${muscle}-${weekStart.getTime()}`;
            if (value <= 0) {
              return (
                <span
                  key={key}
                  className="flex h-[30px] items-center justify-center rounded-[9px] bg-zinc-900/[0.06] text-xs text-zinc-400 dark:bg-white/[0.08] dark:text-zinc-600"
                >
                  <span aria-hidden="true">–</span>
                  <span className="sr-only">0</span>
                </span>
              );
            }
            if (metric === "volume") {
              return (
                <span
                  key={key}
                  className="relative flex h-[30px] items-center justify-center overflow-hidden rounded-[9px] text-xs font-bold tabular-nums"
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 bg-accent"
                    style={{ opacity: 0.12 + 0.5 * (max > 0 ? value / max : 0) }}
                  />
                  <span className="relative">{formatCompact(value)}</span>
                  <span className="sr-only"> {units}</span>
                </span>
              );
            }
            const status = weeklySetStatus(value, goal);
            return (
              <span
                key={key}
                className={`flex h-[30px] items-center justify-center rounded-[9px] text-[13px] font-bold tabular-nums ${CELL_TINT[status]} ${STATUS_TEXT[status]}`}
              >
                {formatValue(value, metric, units)}
                <span className="sr-only">, {STATUS_LABEL[status]}</span>
              </span>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * "Weekly volume by muscle group" (STORIES.md S7), redesigned in #982: this
 * week's muscles in one card (body map, bars for what was trained, the rest
 * folded into one row), then sets per week as a grid. Secondary muscles count
 * at half weight — see `weeklyVolumeByMuscle`'s doc comment in
 * packages/core/src/history/volume-by-muscle.ts for why.
 */
export function MuscleVolume() {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  // Sets per muscle is what lifters program by, so it's the default.
  const [metric, setMetric] = useState<Metric>("sets");
  // Read after mount so the server render and first client render match.
  const [goal, setGoal] = useState<TrainingGoal>("hypertrophy");
  useEffect(() => setGoal(readStoredGoal()), []);
  const [showRested, setShowRested] = useState(false);
  const detail = showsMuscleDetail(settings);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setOpenGroups(readOpenGroups()), []);
  const toggleGroup = (group: string) => {
    setOpenGroups((previous) => {
      const next = new Set(previous);
      if (!next.delete(group)) next.add(group);
      writeOpenGroups(next);
      return next;
    });
  };
  const chooseGoal = (next: TrainingGoal) => {
    setGoal(next);
    writeStoredGoal(next);
  };
  const rawSessions = useLiveQuery(() => db.sessions.toArray(), []);
  const rawSessionExercises = useLiveQuery(() => db.sessionExercises.toArray(), []);
  const exercises = useLiveQuery(() => db.exercises.toArray(), []);
  const rawSets = useLiveQuery(() => db.sets.toArray(), []);
  // Not a bare new Date(): the app can resume days later with this still mounted (#523).
  const today = useToday();

  const allWeeks = useMemo(() => {
    const sets = buildMuscleVolumeSets(
      rawSessions ?? [],
      rawSessionExercises ?? [],
      exercises ?? [],
      rawSets ?? [],
    );
    return weeklyVolumeByMuscle(sets, settings.weekStart);
  }, [rawSessions, rawSessionExercises, exercises, rawSets, settings.weekStart]);

  const currentWeekStart = startOfWeek(today, settings.weekStart).getTime();
  // The last six calendar weeks, oldest first, whether or not they had sets.
  const columns = useMemo(() => {
    const byStart = new Map(allWeeks.map((week) => [week.weekStart.getTime(), week]));
    const currentStart = new Date(currentWeekStart);
    return Array.from({ length: WEEKS_SHOWN }, (_, index) => {
      const weekStart = new Date(
        currentStart.getFullYear(),
        currentStart.getMonth(),
        currentStart.getDate() - (WEEKS_SHOWN - 1 - index) * 7,
      );
      return { weekStart, week: byStart.get(weekStart.getTime()) };
    });
  }, [allWeeks, currentWeekStart]);
  const thisWeek = columns.at(-1)?.week;

  // Muscles trained in any week shown, busiest first, for the grid's rows and the rested row.
  const muscles = useMemo(() => {
    const totals = new Map<string, number>();
    for (const { week } of columns) {
      if (!week) continue;
      for (const [muscle, value] of Object.entries(valuesFor(week, metric))) {
        if (value > 0) totals.set(muscle, (totals.get(muscle) ?? 0) + value);
      }
    }
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([m]) => m);
  }, [columns, metric]);

  const trained = thisWeek ? rowsFor(thisWeek, metric, []).filter(([, value]) => value > 0) : [];
  const trainedSet = new Set(trained.map(([muscle]) => muscle));
  const rested = muscles.filter((muscle) => !trainedSet.has(muscle));
  const shown: [string, number][] = showRested
    ? [...trained, ...rested.map((muscle): [string, number] => [muscle, 0])]
    : trained;
  // In sets mode the scale also fits the whole target band.
  const max = Math.max(
    metric === "sets" ? WEEKLY_SET_TARGETS[goal].max : 0,
    ...(thisWeek ? Object.values(valuesFor(thisWeek, metric)) : []),
  );
  const mapValues = thisWeek ? valuesFor(thisWeek, metric) : {};

  const loading =
    rawSessions === undefined ||
    rawSessionExercises === undefined ||
    exercises === undefined ||
    rawSets === undefined;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <LoadingText />
      </div>
    );
  }

  return (
    <>
      <section aria-labelledby="muscle-volume-title" className="flex flex-col gap-2">
        <h2
          id="muscle-volume-title"
          className={`${SECTION_LABEL} flex items-baseline justify-between px-1`}
        >
          Muscles
          <span className="text-sm font-medium normal-case tracking-normal">This week</span>
        </h2>
        <div className="surface flex flex-col p-4">
          <div className="flex items-center gap-2">
            <div role="tablist" aria-label="Measure" className={`${TWO_SEGMENTS} w-36 shrink-0`}>
              {METRICS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={metric === option.value}
                  data-ripple
                  onClick={() => setMetric(option.value)}
                  className={segmentClass(metric === option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {metric === "sets" && (
              <div className="relative ml-auto flex min-h-11 min-w-0 items-center gap-1 whitespace-nowrap rounded-control bg-zinc-900/[0.07] px-3 text-sm font-semibold dark:bg-white/[0.12]">
                <span className="truncate">{GOALS.find((g) => g.value === goal)?.label}</span>
                <span className="shrink-0 text-zinc-500 tabular-nums">
                  {formatRange(WEEKLY_SET_TARGETS[goal])}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" strokeWidth={2} />
                <select
                  aria-label="Goal"
                  value={goal}
                  onChange={(event) => chooseGoal(event.target.value as TrainingGoal)}
                  className="absolute inset-0 w-full min-w-0 cursor-pointer appearance-none opacity-0 text-base"
                >
                  {GOALS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} {formatRange(WEEKLY_SET_TARGETS[option.value])}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <BodyMap
            className="mx-auto mt-3.5 w-full max-w-[240px]"
            shading={heatmapShading(mapValues, max)}
            surfaceShading={
              detail && thisWeek
                ? heatmapShading(
                    metric === "sets"
                      ? detailSurfaceValues(
                          thisWeek.setsByTarget,
                          thisWeek.otherSetsByTarget,
                          thisWeek.setsByMuscle,
                        )
                      : detailSurfaceValues(
                          thisWeek.volumeByTarget,
                          thisWeek.otherVolumeByTarget,
                          thisWeek.volumeByMuscle,
                        ),
                    max,
                  )
                : undefined
            }
            label={
              trained.length > 0
                ? `Muscles trained this week: ${trained.map(([muscle]) => muscle).join(", ")}.`
                : "No muscles trained this week yet."
            }
          />
          {metric === "sets" && trained.length > 0 && (
            <div className="pt-2 pb-2.5 text-[13px] font-semibold">
              <StatusSummary entries={trained} goal={goal} />
            </div>
          )}
          {shown.length > 0 && (
            <div className={metric === "sets" && trained.length > 0 ? "" : "pt-3"}>
              <WeekVolumeBars
                entries={shown}
                metric={metric}
                max={max}
                units={settings.units}
                goal={goal}
                detail={
                  detail && thisWeek
                    ? { week: thisWeek, open: openGroups, onToggle: toggleGroup }
                    : undefined
                }
              />
            </div>
          )}
          {rested.length > 0 && (
            <button
              type="button"
              aria-expanded={showRested}
              onClick={() => setShowRested((open) => !open)}
              className={`flex min-h-11 items-center gap-2 text-left text-sm ${
                shown.length > 0
                  ? "mt-2 border-t border-zinc-200/80 pt-1 dark:border-zinc-800"
                  : "mt-2"
              }`}
            >
              <span className="shrink-0 font-medium tabular-nums">{rested.length} rested</span>
              <span className="min-w-0 flex-1 truncate capitalize text-zinc-500">
                {showRested ? "" : rested.join(", ")}
              </span>
              <ChevronRight
                aria-hidden="true"
                className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200 ease-in-out motion-reduce:transition-none ${showRested ? "rotate-90" : ""}`}
                strokeWidth={2}
              />
            </button>
          )}
        </div>
      </section>
      {muscles.length > 0 && (
        <section aria-labelledby="weeks-grid-title" className="flex flex-col gap-2">
          <h2 id="weeks-grid-title" className={`${SECTION_LABEL} px-1`}>
            {metric === "sets" ? "Sets per week" : "Volume per week"}
          </h2>
          <div className="surface p-4">
            <WeeksGrid
              weeks={columns}
              metric={metric}
              goal={goal}
              muscles={muscles}
              currentWeekStart={currentWeekStart}
              units={settings.units}
            />
          </div>
        </section>
      )}
    </>
  );
}
