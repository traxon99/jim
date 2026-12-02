import {
  type ExercisePreferenceRowLike,
  buildExercisePreferenceMap,
} from "../exercises/preference";
import type { InjuryLike } from "../injuries/effects";
import { sickDayKeys } from "../sick-days";
import type { DprHistoryEntry } from "./decide";
import type { ExperienceLevel } from "./goal";
import { DPR_DELOAD_WEEK_DAYS } from "./lift-status";
import {
  type DprRotation,
  computeRotation,
  parseRotationConfig,
  rotationSessions,
} from "./rotation";
import { type TierOverrides, resolveLiftTier } from "./tier";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * This week's rotation for a running block (issue #911), the one call the
 * app, the MCP server and `dpr_status` share, so all of them see the same
 * pushed and held lifts from the same rows.
 */
export function blockRotation(input: {
  block: {
    startedAt: Date;
    endsAt: Date;
    status: "active" | "deload" | "completed";
    experience: ExperienceLevel;
  };
  /** The block's focused lifts, in program order. */
  liftIds: readonly string[];
  exercises: ReadonlyMap<
    string,
    {
      id: string;
      name: string;
      slug?: string | null;
      mechanic?: "compound" | "isolation" | null;
      primaryMuscles?: readonly string[];
      secondaryMuscles?: readonly string[];
    }
  >;
  tierOverrides: TierOverrides;
  preferences?: readonly ExercisePreferenceRowLike[];
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[];
  injuries?: readonly InjuryLike[];
  sickDays?: readonly { day: string; deletedAt: Date | null }[];
  /** The stored `users.dpr_rotation`. */
  config: unknown;
  weekStart: number | null | undefined;
  /** The block's deload weeks so far (`blockDeloads`, issue #915). */
  deloadWeeks?: readonly string[];
  dayKeyOf: (date: Date) => string;
  now: Date;
}): DprRotation {
  const preferenceMap = buildExercisePreferenceMap(input.preferences ?? []);
  const { block } = input;
  return computeRotation({
    lifts: input.liftIds.flatMap((id) => {
      const exercise = input.exercises.get(id);
      if (!exercise) return [];
      return [
        {
          ...exercise,
          tier: resolveLiftTier(exercise, input.tierOverrides),
          preference: exercise.slug ? (preferenceMap.get(exercise.slug) ?? null) : null,
        },
      ];
    }),
    sessions: rotationSessions(input.history, input.dayKeyOf),
    injuries: input.injuries ?? [],
    sickDays: sickDayKeys(input.sickDays ?? []),
    level: block.experience,
    config: parseRotationConfig(input.config),
    startDay: input.dayKeyOf(block.startedAt),
    today: input.dayKeyOf(input.now),
    weekStart: input.weekStart ?? 0,
    deloadFrom:
      block.status === "deload"
        ? input.dayKeyOf(new Date(block.endsAt.getTime() - DPR_DELOAD_WEEK_DAYS * DAY_MS))
        : null,
    deloadWeeks: input.deloadWeeks,
  });
}
