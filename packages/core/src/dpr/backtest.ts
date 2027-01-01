import { type DprHistoryEntry, type RepRange, decideNextWeight, sessionsForKey } from "./decide";
import { type LoadStep, stepSize } from "./equipment-increments";
import { learnRpeBias } from "./estimate";
import type { ExperienceLevel } from "./goal";
import type { DprPreset } from "./presets";
import { type DprProfile, profilePreset } from "./profile";
import {
  type BacktestSummary,
  type SuggestionScore,
  loggedTopSets,
  scoreSuggestion,
  summarizeScores,
} from "./suggestion";

/**
 * Backtest (issue #906): replays a user's history oldest-first, asks
 * `decideNextWeight` what it would have suggested before each session (from
 * the sessions before it, at the session's own rep range), and scores that
 * against what was logged. Pure and offline: the log of real suggestions
 * (`DprSuggestion`) is scored with the same `scoreSuggestion`.
 */

export interface BacktestOptions {
  preset: DprPreset;
  /** The smallest loadable step for a lift. */
  incrementFor: (exerciseId: string) => LoadStep;
  /**
   * A lift's progression profile (issue #908). Absent, or null for a lift,
   * replays the v1 rules, so the two engines can be compared on one history.
   */
  profileFor?: (exerciseId: string) => DprProfile | null;
  /** The lifter's level, for the e1RM estimate (issue #909). Absent: intermediate. */
  experience?: ExperienceLevel | null;
}

export interface BacktestRow {
  exerciseId: string;
  date: Date;
  repRange: RepRange;
  increment: number;
  score: SuggestionScore;
}

/** One row per session that had history to suggest from and a logged top set. */
export function backtestHistory(
  history: readonly DprHistoryEntry[],
  options: BacktestOptions,
): BacktestRow[] {
  const byExercise = new Map<string, DprHistoryEntry[]>();
  for (const entry of history) {
    const list = byExercise.get(entry.exerciseId) ?? [];
    list.push(entry);
    byExercise.set(entry.exerciseId, list);
  }
  const rows: BacktestRow[] = [];
  const allOldestFirst = [...history].sort((a, b) => a.date.getTime() - b.date.getTime());
  // The RPE bias as it stood before each date, learned from every lift (issue #909).
  const biasBefore = (date: Date) =>
    learnRpeBias(allOldestFirst.filter((entry) => entry.date < date));
  for (const [exerciseId, entries] of byExercise) {
    const oldestFirst = [...entries].sort((a, b) => a.date.getTime() - b.date.getTime());
    const increment = options.incrementFor(exerciseId);
    const profile = options.profileFor?.(exerciseId) ?? null;
    const rpeCap = profile ? profilePreset(profile, options.preset).rpeCap : options.preset.rpeCap;
    for (const entry of oldestFirst) {
      const logged = loggedTopSets(entry.sets);
      if (!logged) continue;
      const prior = oldestFirst.filter((other) => other.date < entry.date);
      const decision = decideNextWeight({
        sessions: sessionsForKey(prior, exerciseId, entry.repRange, entry.tempo ?? null),
        repRange: entry.repRange,
        preset: options.preset,
        increment,
        now: entry.date,
        fallbackWeight: null,
        profile,
        estimateSessions: prior.map((other) => ({ ...other, tempo: other.tempo ?? null })),
        tempo: entry.tempo ?? null,
        experience: options.experience,
        rpeBias: biasBefore(entry.date),
      });
      const score = scoreSuggestion(
        {
          call: decision.call,
          weight: decision.weight,
          targetReps: decision.targetReps,
          rpeCap,
          repRange: entry.repRange,
        },
        logged,
      );
      if (score)
        rows.push({
          exerciseId,
          date: entry.date,
          repRange: entry.repRange,
          increment: stepSize(increment),
          score,
        });
    }
  }
  return rows.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function summarizeBacktest(rows: readonly BacktestRow[]): BacktestSummary {
  return summarizeScores(rows);
}
