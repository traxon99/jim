import { type BacktestRow, backtestHistory, summarizeBacktest } from "./backtest";
import type { DprSetKind, RepRange } from "./decide";
import { DPR_PRESETS, type DprPresetName } from "./presets";
import { type DprSourceRows, type DprSourceSet, buildDprSnapshot, toDprSet } from "./snapshot";
import {
  type BacktestSummary,
  type SuggestionScore,
  loggedTopSets,
  parseDprSuggestion,
  scoreSuggestion,
  summarizeScores,
} from "./suggestion";

/**
 * The backtest on a JSON data export (issue #242's `jim-export-*.json`), for
 * the dev script (`pnpm --filter @jim/core backtest`): the replay of
 * `decideNextWeight` over the history, and the suggestions that were stored
 * with each workout, each scored against what was lifted.
 */

export interface BacktestReport {
  units: "lb" | "kg";
  preset: DprPresetName;
  increment: number;
  /** What PRP would suggest today, replayed over the whole history. */
  replay: BacktestSummary;
  /** The suggestions actually stored with workouts (none for older ones). */
  stored: BacktestSummary;
}

type Json = Record<string, unknown>;

function rows(data: Json, key: string): Json[] {
  const value = data[key];
  return Array.isArray(value) ? (value as Json[]) : [];
}

function date(value: unknown): Date {
  return new Date(String(value));
}

function dateOrNull(value: unknown): Date | null {
  return value === null || value === undefined ? null : date(value);
}

function str(value: unknown): string {
  return String(value);
}

export interface BacktestExportOptions {
  /** The smallest loadable step; defaults to 5 lb or 2.5 kg. */
  increment?: number;
  preset?: DprPresetName;
}

export function backtestExport(raw: unknown, options: BacktestExportOptions = {}): BacktestReport {
  if (typeof raw !== "object" || raw === null || (raw as Json).app !== "jim") {
    throw new Error("Not a Jim data export.");
  }
  const data = raw as Json;
  const settings = (data.settings ?? {}) as Json;
  const units = settings.units === "kg" ? "kg" : "lb";
  const presetName =
    options.preset ?? ((settings.dprAggressiveness as DprPresetName) || "moderate");
  const preset = DPR_PRESETS[presetName] ?? DPR_PRESETS.moderate;
  const increment = options.increment ?? (units === "kg" ? 2.5 : 5);
  const defaultRange: RepRange = {
    low: Number(settings.dprDefaultRepLow) || 6,
    high: Number(settings.dprDefaultRepHigh) || 10,
  };

  const sessionExercises = rows(data, "sessionExercises");
  const sets: DprSourceSet[] = rows(data, "sets").map((set) => ({
    id: str(set.id),
    sessionExerciseId: str(set.sessionExerciseId),
    setIndex: Number(set.setIndex),
    kind: str(set.kind) as DprSetKind,
    weight: (set.weight as string | number | null) ?? null,
    reps: (set.reps as number | null) ?? null,
    rpe: (set.rpe as string | number | null) ?? null,
    restSeconds: (set.restSeconds as number | null) ?? null,
    restTargetSeconds: (set.restTargetSeconds as number | null) ?? null,
    supersedesId: null,
    deletedAt: null,
  }));
  const source: DprSourceRows = {
    sessions: rows(data, "sessions").map((session) => ({
      id: str(session.id),
      routineId: (session.routineId as string | null) ?? null,
      startedAt: date(session.startedAt),
      endedAt: dateOrNull(session.endedAt),
      deletedAt: null,
      intensity: (session.intensity as "light" | "maintain" | "push" | null) ?? null,
    })),
    sessionExercises: sessionExercises.map((item) => ({
      id: str(item.id),
      sessionId: str(item.sessionId),
      exerciseId: str(item.exerciseId),
      deletedAt: null,
    })),
    sets,
    routines: rows(data, "routines").map((routine) => ({
      id: str(routine.id),
      updatedAt: date(routine.updatedAt),
      deletedAt: null,
    })),
    routineExercises: rows(data, "routineExercises").map((item) => ({
      routineId: str(item.routineId),
      exerciseId: str(item.exerciseId),
      targetRepsLow: (item.targetRepsLow as number | null) ?? null,
      targetRepsHigh: (item.targetRepsHigh as number | null) ?? null,
      updatedAt: date(item.updatedAt),
      deletedAt: null,
    })),
  };

  const snapshot = buildDprSnapshot(source, defaultRange);
  const replayRows: BacktestRow[] = backtestHistory(snapshot.history, {
    preset,
    incrementFor: () => increment,
  });

  const setsBySessionExercise = new Map<string, DprSourceSet[]>();
  for (const set of sets) {
    const list = setsBySessionExercise.get(set.sessionExerciseId) ?? [];
    list.push(set);
    setsBySessionExercise.set(set.sessionExerciseId, list);
  }
  const stored: { score: SuggestionScore; increment: number }[] = [];
  for (const item of sessionExercises) {
    const suggestion = parseDprSuggestion(item.dprSuggestion);
    if (!suggestion) continue;
    const logged = loggedTopSets(
      (setsBySessionExercise.get(str(item.id)) ?? [])
        .sort((a, b) => a.setIndex - b.setIndex)
        .map(toDprSet),
    );
    if (!logged) continue;
    const score = scoreSuggestion(suggestion, logged);
    if (score) stored.push({ score, increment });
  }

  return {
    units,
    preset: preset.name,
    increment,
    replay: summarizeBacktest(replayRows),
    stored: summarizeScores(stored),
  };
}
