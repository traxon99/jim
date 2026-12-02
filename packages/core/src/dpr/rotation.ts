import { type InjuryLike, injuryHit, injuryRuleFor, isInjuryOpenOn } from "../injuries/effects";
import type { DprHistoryEntry } from "./decide";
import type { ExperienceLevel } from "./goal";
import { countsForDpr, isCalibrationSet } from "./set-kinds";
import type { LiftTier } from "./tier";

/**
 * PRP's weekly rotation (PRP v2, issue #910): each week a few lifts are
 * pushed (UP-eligible) and the rest are held, and the pushed set rotates by a
 * credit scheme. It's a pure function of history and the stored rotation
 * config, replayed week by week from the block's start, so the same rows
 * always give the same pushed set (ADR-016: calls stay derived).
 */

// ---------------------------------------------------------------------------
// Stored config
// ---------------------------------------------------------------------------

/** Most pushed lifts a manual count may name. */
export const DPR_ROTATION_COUNT_MAX = 30;
/** Pins and skips kept in one config; old skips drop off first. */
export const DPR_ROTATION_ENTRIES_MAX = 100;

export interface DprRotationSkip {
  exerciseId: string;
  /** The first day of the skipped week, YYYY-MM-DD. */
  week: string;
}

/** The user's rotation config (users.dpr_rotation). Everything else is derived. */
export interface DprRotationConfig {
  /** Pushed lifts per week; null is automatic. */
  count: number | null;
  /** Lifts always pushed. */
  pins: readonly string[];
  /** Lifts held for one week each. */
  skips: readonly DprRotationSkip[];
}

export const EMPTY_ROTATION_CONFIG: DprRotationConfig = { count: null, pins: [], skips: [] };

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= DPR_ROTATION_COUNT_MAX
  );
}

/** Reads a stored rotation config, dropping anything malformed. */
export function parseRotationConfig(value: unknown): DprRotationConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return EMPTY_ROTATION_CONFIG;
  }
  const raw = value as Record<string, unknown>;
  const count = isValidCount(raw.count) ? raw.count : null;
  const pins = Array.isArray(raw.pins)
    ? [...new Set(raw.pins.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : [];
  const skips: DprRotationSkip[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.skips)) {
    for (const skip of raw.skips) {
      if (typeof skip !== "object" || skip === null) continue;
      const { exerciseId, week } = skip as Record<string, unknown>;
      if (typeof exerciseId !== "string" || !exerciseId) continue;
      if (typeof week !== "string" || !DAY_KEY_RE.test(week)) continue;
      const key = `${exerciseId}|${week}`;
      if (seen.has(key)) continue;
      seen.add(key);
      skips.push({ exerciseId, week });
    }
  }
  return {
    count,
    pins: pins.slice(0, DPR_ROTATION_ENTRIES_MAX),
    skips: skips.slice(-DPR_ROTATION_ENTRIES_MAX),
  };
}

/** Whether a stored value is a well-formed rotation config (the settings PATCH check). */
export function isValidRotationConfig(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if ("count" in raw && raw.count !== null && !isValidCount(raw.count)) return false;
  if ("pins" in raw) {
    if (!Array.isArray(raw.pins) || raw.pins.length > DPR_ROTATION_ENTRIES_MAX) return false;
    if (!raw.pins.every((id) => typeof id === "string" && id.length > 0)) return false;
  }
  if ("skips" in raw) {
    if (!Array.isArray(raw.skips) || raw.skips.length > DPR_ROTATION_ENTRIES_MAX) return false;
    for (const skip of raw.skips) {
      if (typeof skip !== "object" || skip === null) return false;
      const { exerciseId, week } = skip as Record<string, unknown>;
      if (typeof exerciseId !== "string" || !exerciseId) return false;
      if (typeof week !== "string" || !DAY_KEY_RE.test(week)) return false;
    }
  }
  return true;
}

/** One edit to the rotation config, from the app's pin/skip controls or the MCP tool. */
export type DprRotationChange =
  | { pin: string }
  | { unpin: string }
  /** Hold a lift for the week starting `week`. */
  | { skip: string; week: string }
  | { unskip: string; week: string }
  /** The manual pushed count; null returns to automatic. */
  | { count: number | null };

/**
 * The config after one edit. Pins and skips stay unique and capped, and
 * skips for weeks before `thisWeek` are dropped, since they no longer apply.
 */
export function applyRotationChange(
  config: DprRotationConfig,
  change: DprRotationChange,
  thisWeek: string,
): DprRotationConfig {
  let { count, pins, skips } = config;
  skips = skips.filter((skip) => skip.week >= thisWeek);
  if ("pin" in change) {
    pins = pins.includes(change.pin) ? pins : [...pins, change.pin];
  } else if ("unpin" in change) {
    pins = pins.filter((id) => id !== change.unpin);
  } else if ("skip" in change) {
    const exists = skips.some((s) => s.exerciseId === change.skip && s.week === change.week);
    if (!exists) skips = [...skips, { exerciseId: change.skip, week: change.week }];
  } else if ("unskip" in change) {
    skips = skips.filter((s) => !(s.exerciseId === change.unskip && s.week === change.week));
  } else {
    count = change.count;
  }
  return {
    count,
    pins: pins.slice(0, DPR_ROTATION_ENTRIES_MAX),
    skips: skips.slice(-DPR_ROTATION_ENTRIES_MAX),
  };
}

// ---------------------------------------------------------------------------
// Muscle groups and movement patterns
// ---------------------------------------------------------------------------

/** The major muscle group each catalog muscle counts toward, for one pushed lift per group. */
const MUSCLE_GROUP: Readonly<Record<string, string>> = {
  chest: "chest",
  lats: "back",
  "middle back": "back",
  traps: "back",
  shoulders: "shoulders",
  quadriceps: "quads",
  hamstrings: "posterior",
  glutes: "posterior",
  "lower back": "posterior",
  adductors: "hips",
  abductors: "hips",
  biceps: "biceps",
  forearms: "biceps",
  triceps: "triceps",
  calves: "calves",
  abdominals: "core",
  "hip flexors": "core",
  neck: "neck",
};

/** The major muscle groups a lift's primary muscles fall in. */
export function liftMuscleGroups(exercise: { primaryMuscles?: readonly string[] }): string[] {
  const groups = new Set<string>();
  for (const muscle of exercise.primaryMuscles ?? []) {
    groups.add(MUSCLE_GROUP[muscle] ?? muscle);
  }
  return [...groups].sort();
}

export type MovementPattern =
  | "squat"
  | "hinge"
  | "horizontal_push"
  | "vertical_push"
  | "horizontal_pull"
  | "vertical_pull"
  | "carry";

const PATTERNS: readonly [MovementPattern, RegExp][] = [
  ["carry", /\b(carry|farmer|farmers|yoke)\b/],
  ["vertical_pull", /\b(pull ?ups?|chin ?ups?|pulldowns?|pull down|lat pull)\b/],
  ["vertical_push", /\b(overhead|military|shoulder press|push press|arnold|handstand|jerk)\b/],
  [
    "hinge",
    /\b(deadlift|rdl|romanian|good ?morning|hip thrust|glute bridge|swing|rack pull|pull through|hyperextension|back extension)\b/,
  ],
  ["squat", /\b(squat|leg press|lunge|step ?up|hack)\b/],
  ["horizontal_push", /\b(bench|chest press|push ?ups?|dips?|floor press)\b/],
  ["horizontal_pull", /\b(rows?)\b/],
];

/**
 * A compound lift's movement pattern from its name, so one week doesn't push
 * squat, leg press and split squat together. Isolation work has none; the
 * muscle-group rule spreads it instead.
 */
export function movementPattern(exercise: {
  name: string;
  mechanic?: "compound" | "isolation" | null;
}): MovementPattern | null {
  if (exercise.mechanic === "isolation") return null;
  const name = exercise.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  for (const [pattern, re] of PATTERNS) {
    if (re.test(name)) return pattern;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

/** Credit a held lift earns each counted week, by tier. */
export const ROTATION_CREDIT: Readonly<Record<LiftTier, number>> = {
  main: 2,
  secondary: 1.5,
  accessory: 1,
};
/** Extra weekly credit for a Liked lift. */
export const ROTATION_LIKED_CREDIT = 0.5;

/**
 * Weeks between re-picks by level: null is rotation off (a novice pushes
 * every lift), 1 is weekly, 2 is an advanced lifter's emphasis wave.
 */
export const ROTATION_CADENCE_WEEKS: Readonly<Record<ExperienceLevel, number | null>> = {
  novice: null,
  intermediate: 1,
  advanced: 2,
};

export interface RotationLift {
  id: string;
  name: string;
  /** The tier PRP uses (`resolveLiftTier`). */
  tier: LiftTier;
  mechanic?: "compound" | "isolation" | null;
  primaryMuscles?: readonly string[];
  secondaryMuscles?: readonly string[];
  preference?: "like" | "dislike" | null;
}

/** One completed session of one lift, on the user's local day. */
export interface RotationSession {
  exerciseId: string;
  day: string;
  /** A working set was logged with a weight (#889's "recorded weight"). */
  weighted: boolean;
  /** A calibration set was logged (issue #912). */
  calibrated?: boolean;
}

/**
 * Sessions since healing that bring a lift back into rotation without a
 * calibration set (issue #912), so a lift whose call never asked for one
 * can't be held for good.
 */
export const RETURN_SESSIONS_WITHOUT_CALIBRATION = 2;

export interface DprRotationInput {
  /** The lifts in rotation, in program order (ties go to the earlier one). */
  lifts: readonly RotationLift[];
  sessions: readonly RotationSession[];
  injuries?: readonly InjuryLike[];
  /** Sick days, YYYY-MM-DD: a week with one doesn't count. */
  sickDays?: readonly string[];
  level: ExperienceLevel;
  config?: DprRotationConfig;
  /** The day the rotation starts from (the block's start). */
  startDay: string;
  today: string;
  /** 0 = Sunday … 6 = Saturday, the user's setting. */
  weekStart: number;
  /** First day of the block's deload, when it has one: those weeks push nothing. */
  deloadFrom?: string | null;
  /** Deload weeks inside the block (their first days, issue #915): they push nothing either. */
  deloadWeeks?: readonly string[];
}

export type RotationReason =
  /** Pushed: */
  | "pinned"
  | "carried"
  | "rotation"
  | "all"
  /** Held: */
  | "held"
  | "skipped"
  | "disliked"
  | "injured"
  | "returning"
  | "deload"
  | "no_weight";

export interface DprRotationLift {
  exerciseId: string;
  pushed: boolean;
  reason: RotationReason;
  /** Credit going into this week; the highest-credit lifts are pushed next. */
  credit: number;
  /** The weeks of the block it was pushed in, this one included, oldest first (issue #913). */
  pushedWeeks: string[];
}

export interface DprRotation {
  /** False for a novice: every eligible lift is pushed. */
  rotating: boolean;
  /** Weeks between re-picks; null when not rotating. */
  cadenceWeeks: number | null;
  /** The first day of this week, YYYY-MM-DD. */
  week: string;
  /** Pushed lifts this week, as picked (automatic or the manual count). */
  count: number;
  automatic: boolean;
  /** Every lift, in program order. */
  lifts: DprRotationLift[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayToTime(day: string): number {
  return Date.parse(`${day}T12:00:00Z`);
}

function addDays(day: string, days: number): string {
  return new Date(dayToTime(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The first day of `day`'s week, YYYY-MM-DD. */
export function rotationWeekOf(day: string, weekStart: number): string {
  const weekday = new Date(dayToTime(day)).getUTCDay();
  return addDays(day, -((weekday - weekStart + 7) % 7));
}

/** PRP history as rotation sessions, one per lift per session. */
export function rotationSessions(
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[],
  dayKeyOf: (date: Date) => string,
): RotationSession[] {
  return history.map((entry) => ({
    exerciseId: entry.exerciseId,
    day: dayKeyOf(entry.date),
    weighted: entry.sets.some((set) => countsForDpr(set.kind) && (set.weight ?? 0) > 0),
    calibrated: entry.sets.some((set) => isCalibrationSet(set)),
  }));
}

/** Holds the lift while open: avoid and light rules, or with no rule a primary hit. */
function injuryHolds(injury: InjuryLike, lift: RotationLift): boolean {
  const rule = injuryRuleFor(injury, lift.id);
  if (rule) return rule.effect === "avoid" || rule.effect === "light";
  return (
    injuryHit(
      { primaryMuscles: lift.primaryMuscles ?? [], secondaryMuscles: lift.secondaryMuscles ?? [] },
      injury.area,
    ) === "primary"
  );
}

interface WeekContext {
  week: string;
  /** Lifts that may be pushed or earn credit this week. */
  eligible: RotationLift[];
  /** Why each ineligible lift is held. */
  blocked: Map<string, RotationReason>;
  skipped: Set<string>;
}

const TIER_RANK: Record<LiftTier, number> = { main: 0, secondary: 1, accessory: 2 };

export function rotationCredit(lift: RotationLift): number {
  return ROTATION_CREDIT[lift.tier] + (lift.preference === "like" ? ROTATION_LIKED_CREDIT : 0);
}

/** About one per major muscle group, about a third of the lifts, at least one. */
export function automaticRotationCount(lifts: readonly RotationLift[]): number {
  if (lifts.length === 0) return 0;
  const groups = new Set(lifts.flatMap((lift) => liftMuscleGroups(lift)));
  return Math.max(1, Math.min(Math.max(groups.size, 1), Math.ceil(lifts.length / 3)));
}

/**
 * This week's pushed and held lifts. Each lift earns credit every counted
 * week it's held (main 2, secondary 1.5, accessory 1, Liked +0.5) and goes
 * back to 0 once it's pushed and trained; each re-pick pushes the highest
 * credit, one per major muscle group and movement pattern. Pins are always
 * pushed and skips held for their week. A pushed lift that wasn't trained
 * stays pushed. A week with a sick day, a deload, or no training doesn't
 * count. Disliked lifts, lifts an open injury holds, and a healed lift not
 * yet calibrated since (issue #912) are held and earn nothing.
 */
export function computeRotation(input: DprRotationInput): DprRotation {
  const config = input.config ?? EMPTY_ROTATION_CONFIG;
  const cadence = ROTATION_CADENCE_WEEKS[input.level];
  const lifts = input.lifts;
  const order = new Map(lifts.map((lift, index) => [lift.id, index]));
  const pins = new Set(config.pins);
  const sickWeeks = new Set(
    (input.sickDays ?? []).map((day) => rotationWeekOf(day, input.weekStart)),
  );
  const deloadWeek =
    input.deloadFrom != null ? rotationWeekOf(input.deloadFrom, input.weekStart) : null;
  const deloadWeeks = new Set(input.deloadWeeks ?? []);
  const injuries = (input.injuries ?? []).filter((injury) => !injury.deletedAt);

  const sessionsOf = new Map<string, RotationSession[]>();
  for (const session of input.sessions) {
    const list = sessionsOf.get(session.exerciseId) ?? [];
    list.push(session);
    sessionsOf.set(session.exerciseId, list);
  }

  const currentWeek = rotationWeekOf(input.today, input.weekStart);
  const firstWeek = rotationWeekOf(
    input.startDay <= input.today ? input.startDay : input.today,
    input.weekStart,
  );

  function contextFor(week: string): WeekContext {
    // Judged as the week starts, so the pushed set holds still all week;
    // this week's injuries are judged today, so a new one takes effect now.
    const day = week === currentWeek ? input.today : week;
    const eligible: RotationLift[] = [];
    const blocked = new Map<string, RotationReason>();
    const skipped = new Set(
      config.skips.filter((skip) => skip.week === week).map((skip) => skip.exerciseId),
    );
    for (const lift of lifts) {
      const sessions = sessionsOf.get(lift.id) ?? [];
      if (!sessions.some((s) => s.weighted && s.day < week)) {
        blocked.set(lift.id, "no_weight");
        continue;
      }
      if ((deloadWeek !== null && week >= deloadWeek) || deloadWeeks.has(week)) {
        blocked.set(lift.id, "deload");
        continue;
      }
      if (lift.preference === "dislike") {
        blocked.set(lift.id, "disliked");
        continue;
      }
      if (injuries.some((injury) => isInjuryOpenOn(injury, day) && injuryHolds(injury, lift))) {
        blocked.set(lift.id, "injured");
        continue;
      }
      const healed = injuries
        .filter((injury) => injury.healedOn !== null && injury.healedOn <= day)
        .filter((injury) => injuryHolds(injury, lift))
        .map((injury) => injury.healedOn as string)
        .sort()
        .at(-1);
      const since = healed ? sessions.filter((s) => s.day >= healed && s.day < week) : [];
      if (
        healed &&
        !since.some((s) => s.calibrated) &&
        since.length < RETURN_SESSIONS_WITHOUT_CALIBRATION
      ) {
        blocked.set(lift.id, "returning");
        continue;
      }
      eligible.push(lift);
    }
    return { week, eligible, blocked, skipped };
  }

  const credit = new Map<string, number>();
  const creditOf = (id: string) => credit.get(id) ?? 0;

  function pick(
    ctx: WeekContext,
    keep: ReadonlyMap<string, RotationReason>,
  ): { pushed: Map<string, RotationReason>; count: number } {
    const pushed = new Map<string, RotationReason>();
    const candidates = ctx.eligible.filter((lift) => !ctx.skipped.has(lift.id));
    if (cadence === null) {
      for (const lift of candidates) pushed.set(lift.id, "all");
      return { pushed, count: pushed.size };
    }
    const count = Math.min(
      config.count ?? automaticRotationCount(ctx.eligible),
      ctx.eligible.length,
    );
    const byId = new Map(candidates.map((lift) => [lift.id, lift]));
    const groups = new Set<string>();
    const patterns = new Set<string>();
    const take = (lift: RotationLift, reason: RotationReason) => {
      pushed.set(lift.id, reason);
      for (const group of liftMuscleGroups(lift)) groups.add(group);
      const pattern = movementPattern(lift);
      if (pattern) patterns.add(pattern);
    };
    const clashes = (lift: RotationLift) => {
      const pattern = movementPattern(lift);
      return (
        (pattern !== null && patterns.has(pattern)) ||
        liftMuscleGroups(lift).some((group) => groups.has(group))
      );
    };

    for (const lift of candidates) if (pins.has(lift.id)) take(lift, "pinned");
    for (const [id, reason] of keep) {
      const lift = byId.get(id);
      if (!lift || pushed.has(id) || pushed.size >= count) continue;
      take(lift, reason);
    }
    const ranked = candidates
      .filter((lift) => !pushed.has(lift.id))
      .sort(
        (a, b) =>
          creditOf(b.id) - creditOf(a.id) ||
          TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
          (b.preference === "like" ? 1 : 0) - (a.preference === "like" ? 1 : 0) ||
          (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) ||
          a.id.localeCompare(b.id),
      );
    for (const lift of ranked) {
      if (pushed.size >= count) break;
      if (!clashes(lift)) take(lift, "rotation");
    }
    // A manual count the muscle and pattern rule can't fill is filled anyway.
    if (config.count !== null) {
      for (const lift of ranked) {
        if (pushed.size >= count) break;
        if (!pushed.has(lift.id)) take(lift, "rotation");
      }
    }
    return { pushed, count };
  }

  // Lifts pushed again next week, and why: the rest of a wave, or not yet trained.
  let keep = new Map<string, RotationReason>();
  let weeksInWave = 0;
  const pushedWeeks = new Map<string, string[]>();
  for (let week = firstWeek; ; week = addDays(week, 7)) {
    const ctx = contextFor(week);
    const { pushed, count } = pick(ctx, keep);
    for (const id of pushed.keys()) {
      const weeks = pushedWeeks.get(id) ?? [];
      weeks.push(week);
      pushedWeeks.set(id, weeks);
    }

    if (week >= currentWeek) {
      const result: DprRotationLift[] = lifts.map((lift) => {
        const reason =
          pushed.get(lift.id) ??
          ctx.blocked.get(lift.id) ??
          (ctx.skipped.has(lift.id) ? "skipped" : "held");
        return {
          exerciseId: lift.id,
          pushed: pushed.has(lift.id),
          reason,
          credit: creditOf(lift.id),
          pushedWeeks: pushedWeeks.get(lift.id) ?? [],
        };
      });
      return {
        rotating: cadence !== null,
        cadenceWeeks: cadence,
        week,
        count,
        automatic: config.count === null,
        lifts: result,
      };
    }

    const end = addDays(week, 7);
    const trained = new Set(
      input.sessions
        .filter((s) => s.day >= week && s.day < end && order.has(s.exerciseId))
        .map((s) => s.exerciseId),
    );
    const unpinned = [...pushed].filter(([, reason]) => reason !== "pinned");
    const counted = trained.size > 0 && !sickWeeks.has(week) && ctx.eligible.length > 0;
    if (!counted) {
      // Doesn't count as a week: the same lifts stay pushed.
      keep = new Map(unpinned);
      continue;
    }
    for (const lift of ctx.eligible) {
      if (pushed.has(lift.id)) {
        if (trained.has(lift.id)) credit.set(lift.id, 0);
      } else {
        credit.set(lift.id, creditOf(lift.id) + rotationCredit(lift));
      }
    }
    weeksInWave += 1;
    if (cadence !== null && weeksInWave >= cadence) {
      weeksInWave = 0;
      keep = new Map(
        unpinned
          .filter(([id]) => !trained.has(id))
          .map(([id]) => [id, "carried" as RotationReason]),
      );
    } else {
      keep = new Map(unpinned);
    }
  }
}
