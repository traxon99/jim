import { isShortRest } from "../sessions/rest-compliance";
import { rpeAdjustedE1rm } from "./e1rm";
import { jumpFor, roundToIncrement } from "./equipment-increments";
import {
  type E1rmEstimate,
  type EstimateSession,
  type EstimateStep,
  type RpeCheck,
  e1rmTargetWeight,
  runE1rmFilter,
} from "./estimate";
import type { ExperienceLevel } from "./goal";
import {
  DELOAD_PCT,
  DPR_DEFAULT_REP_RANGE,
  type DprPreset,
  FAILURE_RPE,
  LAYOFF_REENTRY,
  OUTPERFORM_MAX_JUMP_PCT,
  OUTPERFORM_RPE_MARGIN,
  SHORT_REST_RPE_CREDIT,
  STAY_TUNING,
} from "./presets";
import { type DprProfile, loadTargetReps, profilePreset } from "./profile";
import { countsForDpr, dprSetRpe, isFailureSet } from "./set-kinds";
import { tempoKey } from "./tempo";

/**
 * The DPR decision engine (issue #208): a pure function of one
 * (exercise, rep range)'s logged history. Nothing it returns is persisted —
 * the decision log is replayed from sets on demand (see `decisionLog`).
 */

export type DprSetKind = "warmup" | "working" | "drop" | "failure";

export interface DprSet {
  kind: DprSetKind;
  weight: number | null;
  reps: number | null;
  rpe: number | null;
  /** Rest taken before this set and its target (issue #233); absent = unknown. */
  restSeconds?: number | null;
  restTargetSeconds?: number | null;
  /** A calibration set PRP asked for or the lifter marked (issue #912). */
  calibration?: boolean | null;
}

/** The "how hard today?" pick for a session (issue #235). */
export type SessionIntensity = "light" | "maintain" | "push";

export interface DprSession {
  date: Date;
  sets: readonly DprSet[];
  /** A "light" session never counts toward or against progression. */
  intensity?: SessionIntensity | null;
}

export interface RepRange {
  low: number;
  high: number;
}

/** "light" only comes from `applyIntensity` — the engine itself never calls it. */
export type DprCall = "increase" | "hold" | "deload" | "reenter" | "light" | "insufficient";

export interface DprDecision {
  call: DprCall;
  /** Suggested working weight for the next session; null only with no history and no fallback. */
  weight: number | null;
  /** The weight the call is made from (last lifted), for "+5 lb" style deltas; null with no history. */
  previousWeight: number | null;
  /**
   * Rep target to aim for at that weight: the bottom of the range after any
   * change; on a hold, one more rep than last time's worst top set (capped to
   * the range), or a repeat after a miss or a high-RPE one-off (issue #448).
   */
  targetReps: number | null;
  /** Short, user-facing, e.g. "Hit 3×8 @ RPE 7.5". */
  reason: string;
  /** Qualifying streak for increase/hold-on-track, miss streak for hold-on-miss/deload. */
  streak: number;
  /**
   * The session the call was judged from, for "last time vs today" (the PRP
   * popover). The newest non-light session; null or absent with no history.
   */
  last?: DprLastSession | null;
  /**
   * The lift's personal e1RM estimate with its band (issue #909), from the
   * history the call was made from; null or absent with none.
   */
  estimate?: E1rmEstimate | null;
}

/** What the lift's top sets came to last time, e.g. 1×12 @ 185, RPE 8.5. */
export interface DprLastSession {
  date: Date;
  weight: number;
  /** How many top sets, and the fewest reps among them. */
  sets: number;
  reps: number;
  /** The top sets' average RPE as logged; null when none was. */
  rpe: number | null;
}

export interface DecideInput {
  /** This (exercise, rep range)'s history, newest first. */
  sessions: readonly DprSession[];
  repRange: RepRange;
  preset: DprPreset;
  increment: number;
  now: Date;
  /** Used when there is no usable history, e.g. the routine's `targetWeight`. */
  fallbackWeight?: number | null;
  /**
   * The lift's progression profile (issue #908). Absent, every lift runs the
   * v1 rules: double progression, every set at the top weight judged, and
   * the preset as is.
   */
  profile?: DprProfile | null;
  /**
   * The lift's whole history, every rep range and tempo, for the e1RM
   * estimate (issue #909). Absent, the estimate reads `sessions`.
   */
  estimateSessions?: readonly EstimateSession[];
  /** The tempo the call is for (issue #916), so the estimate is on its scale. */
  tempo?: string | null;
  /** The lifter's level, for the estimate's expected weekly gain. Absent: intermediate. */
  experience?: ExperienceLevel | null;
  /** The lifter's RPE bias in reps (`learnRpeBias`); absent takes RPE at its word. */
  rpeBias?: number;
  /** An open injury on the lift widens the estimate's band. */
  injured?: boolean;
}

/** How a decision is judged: the preset as the profile runs it, and the profile's mode. */
interface Rules {
  preset: DprPreset;
  mode: DprProfile["mode"];
  /** Only the first set at the top weight is judged; lighter sets are back-offs. */
  topSetOnly: boolean;
}

function rulesFor(input: Pick<DecideInput, "preset" | "profile">): Rules {
  const { profile } = input;
  if (!profile) return { preset: input.preset, mode: "double", topSetOnly: false };
  return {
    preset: profilePreset(profile, input.preset),
    mode: profile.mode,
    topSetOnly: profile.backoffPct !== null,
  };
}

/** The reps every judged top set needs to count toward UP. */
function upReps(range: RepRange, rules: Rules): number {
  return rules.mode === "load" ? loadTargetReps(range) : range.high;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface WorkingSet {
  weight: number;
  reps: number;
  rpe: number | null;
  shortRest: boolean;
  /** Taken to failure (see `isFailureSet`). */
  failure: boolean;
}

interface Summary {
  date: Date;
  sets: WorkingSet[];
  /**
   * The working sets at the top weight. With ramped sets (issue #385) the
   * lighter lead-in sets don't say whether the top weight is moving, so
   * qualifying, missing and RPE are all judged from these.
   */
  topSets: WorkingSet[];
  eligible: boolean;
  topWeight: number;
  /** The top sets' average RPE as judged — history's expectation when the logged one looks too low. */
  avgRpe: number | null;
  /** The top sets' average RPE as logged. */
  loggedRpe: number | null;
  rpeCheck: RpeCheck;
  /** Any working set started on a short rest (issue #233). */
  shortRest: boolean;
  light: boolean;
}

function summarize(session: DprSession, topSetOnly = false, keepProbes = false): Summary | null {
  const sets: WorkingSet[] = [];
  // A calibration set (issue #912) heavier than PRP asked is a probe for the
  // estimate, not the working weight: the call reads the session's other
  // sets. One at or under the ask is the top set (see `summarizeSession`).
  const probe = (set: DprSet) => set.calibration === true && !keepProbes;
  const onlyProbes = session.sets.every((set) => !countsForDpr(set.kind) || probe(set));
  for (const set of session.sets) {
    if (!countsForDpr(set.kind) || set.weight === null || set.reps === null) continue;
    if (probe(set) && !onlyProbes) continue;
    if (set.weight <= 0 || set.reps <= 0) continue;
    sets.push({
      weight: set.weight,
      reps: set.reps,
      rpe: dprSetRpe(set),
      shortRest: isShortRest(set.restSeconds, set.restTargetSeconds),
      failure: isFailureSet(set),
    });
  }
  if (sets.length === 0) return null;

  const topWeight = Math.max(...sets.map((s) => s.weight));
  const atTop = sets.filter((s) => s.weight === topWeight);
  // A strength profile judges the top set alone; sets after it are back-offs (issue #908).
  const topSets = topSetOnly ? atTop.slice(0, 1) : atTop;
  const eligible = topSets.every((s) => s.rpe !== null);
  const avgRpe = eligible
    ? topSets.reduce((sum, s) => sum + (s.rpe ?? 0), 0) / topSets.length
    : null;
  return {
    date: session.date,
    sets,
    topSets,
    eligible,
    topWeight,
    avgRpe,
    loggedRpe: avgRpe,
    rpeCheck: "normal",
    shortRest: sets.some((s) => s.shortRest),
    light: session.intensity === "light",
  };
}

/**
 * A session's summary for the call. The app puts a calibration set in the
 * top set's place (`calibrationSetOrdinal`), so a calibration set at or
 * under the weight PRP asked for that session is the top set, e.g. a ramp
 * of 145, 150 then a calibration 160 at PRP's 160 was a session at 160, not
 * a lighter one at 150. Only a calibration set heavier than the ask is left
 * out as a probe. `depth` bounds the replays of earlier calls.
 */
function summarizeSession(
  session: DprSession,
  input: DecideInput,
  topSetOnly: boolean,
  depth: number,
): Summary | null {
  const without = summarize(session, topSetOnly);
  const probes = session.sets.filter(
    (set) =>
      set.calibration === true &&
      countsForDpr(set.kind) &&
      set.weight !== null &&
      set.weight > 0 &&
      set.reps !== null &&
      set.reps > 0,
  );
  if (!without || probes.length === 0) return without;
  const probeWeight = Math.max(...probes.map((set) => set.weight as number));
  if (probeWeight <= without.topWeight) return without;
  if (depth >= STAY_TUNING.windowSessions) return without;
  // What PRP asked for going into this session.
  const asked = decideCore(
    {
      ...input,
      sessions: input.sessions.filter((s) => s.date < session.date),
      estimateSessions: input.estimateSessions?.filter((s) => s.date < session.date),
      now: session.date,
      fallbackWeight: null,
    },
    false,
    depth + 1,
  ).weight;
  if (asked === null || probeWeight > asked) return without;
  return summarize(session, topSetOnly, true);
}

function summarizeAll(input: DecideInput, topSetOnly: boolean, depth: number): Summary[] {
  return input.sessions
    .map((session) => summarizeSession(session, input, topSetOnly, depth))
    .filter((s): s is Summary => s !== null)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Rest compliance (issue #233): short rests earn some RPE headroom. */
function rpeCapFor(s: Summary, preset: DprPreset): number {
  return preset.rpeCap + (s.shortRest ? SHORT_REST_RPE_CREDIT : 0);
}

/**
 * The top sets' RPE as judged for going UP. A set taken to failure past the
 * top of the range (issue #726) says how hard the top of the range was:
 * failing at 11 on a 6–8 range puts 8 reps at RPE 7.
 */
function qualifyingRpe(s: Summary, range: RepRange): number | null {
  if (s.avgRpe === null) return null;
  if (s.rpeCheck === "low" || !s.topSets.some((set) => set.failure)) return s.avgRpe;
  const total = s.topSets.reduce(
    (sum, set) =>
      sum + (set.failure ? FAILURE_RPE - Math.max(0, set.reps - range.high) : (set.rpe ?? 0)),
    0,
  );
  return total / s.topSets.length;
}

function qualifies(s: Summary, range: RepRange, rules: Rules): boolean {
  const rpe = qualifyingRpe(s, range);
  const reps = upReps(range, rules);
  return (
    s.rpeCheck !== "high" &&
    rpe !== null &&
    rpe <= rpeCapFor(s, rules.preset) &&
    s.topSets.every((set) => set.reps >= reps)
  );
}

/**
 * A miss is a top set short of the rep range on its full rest — coming up
 * short after a skipped rest says more about the rest than the weight. A
 * set taken to failure is never a miss (issue #726): it shows where the
 * limit is, and a high RPE alone just means the set doesn't qualify.
 */
function isMiss(s: Summary, range: RepRange): boolean {
  // An RPE well over what history expects reads as a one-off (or a
  // mislog), not a sign the weight is too heavy (issue #385).
  if (s.rpeCheck === "high") return false;
  return s.topSets.some((set) => set.reps < range.low && !set.shortRest && !set.failure);
}

/** The best RPE-adjusted e1RM among a session's top sets, at its judged RPE. */
function summaryE1rm(s: Summary): number {
  return Math.max(...s.topSets.map((set) => rpeAdjustedE1rm(set.weight, set.reps, s.avgRpe)));
}

/**
 * RPE sanity check (issue #385), now judged against the e1RM estimate
 * (issue #909): each eligible session takes the check the filter made of it
 * against its prediction from the sessions before. Far too low, while the
 * load is within what the estimate supports, and the session is judged at
 * the predicted RPE; far too high and it neither qualifies nor counts as a
 * miss. A third session off the same way in a row is a new normal.
 */
function checkRpe(eligible: Summary[], steps: readonly EstimateStep[]): Summary[] {
  const byDate = new Map(steps.map((step) => [step.date.getTime(), step]));
  return eligible.map((s) => {
    const step = byDate.get(s.date.getTime());
    if (!step || step.rpeCheck === "normal" || s.loggedRpe === null) return s;
    if (step.rpeCheck === "low") return { ...s, avgRpe: step.judgedRpe, rpeCheck: "low" };
    return { ...s, rpeCheck: "high" };
  });
}

function formatNumber(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/**
 * "3×8 @ RPE 7.5", or "8/8/7 @ RPE 8" when the reps differ; with ramped
 * sets, the top sets with their weight, e.g. "1×8 @ 190, RPE 8".
 */
function describe(s: Summary): string {
  const reps = s.topSets.map((set) => set.reps);
  const ramped = s.topSets.length < s.sets.length;
  let repsText = reps.every((r) => r === reps[0]) ? `${reps.length}×${reps[0]}` : reps.join("/");
  if (ramped) repsText += ` @ ${formatNumber(s.topWeight)}`;
  const rpeText = s.loggedRpe === null ? "" : `RPE ${formatNumber(s.loggedRpe)}`;
  const text = rpeText === "" ? repsText : `${repsText}${ramped ? ", " : " @ "}${rpeText}`;
  const failed = s.topSets.some((set) => set.failure) ? `${text} to failure` : text;
  return s.shortRest ? `${failed} on short rest` : failed;
}

function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / DAY_MS);
}

/** Count of newest-first entries matching `predicate`, stopping at the first that doesn't. */
function leadingCount<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  let count = 0;
  for (const item of items) {
    if (!predicate(item)) break;
    count++;
  }
  return count;
}

/** A note on the latest session's RPE when it looked off for its load (issue #385). */
function rpeNote(s: Summary): string {
  if (s.rpeCheck === "low") {
    return ` · RPE ${formatNumber(s.loggedRpe ?? 0)} looks low for this load, judged as ${formatNumber(s.avgRpe ?? 0)}`;
  }
  if (s.rpeCheck === "high")
    return ` · RPE ${formatNumber(s.loggedRpe ?? 0)} looks high vs your history`;
  return "";
}

/**
 * Outperforming DPR (issue #385): the latest session beat the weight DPR
 * suggested for it (by at least a step, at the bottom of the range or
 * better, or at it with reps past the top of the range) at an RPE well
 * under the preset's cap. History is underestimating the lifter, so the
 * next weight comes from the e1RM estimate the session moved (issue #909):
 * the weight it puts the bottom of the range at the preset's RPE cap, at
 * least a normal jump and at most OUTPERFORM_MAX_JUMP_PCT over what was
 * lifted.
 */
function outperformance(
  latest: Summary,
  input: DecideInput,
  rules: Rules,
  estimate: E1rmEstimate | null,
): { suggested: number; weight: number } | null {
  const { repRange, increment } = input;
  const { preset } = rules;
  // Reps-first lifts never jump: one dumbbell step is already 15–25% (issue #908).
  if (rules.mode === "reps") return null;
  if (latest.rpeCheck !== "normal" || latest.avgRpe === null) return null;
  if (latest.avgRpe > preset.rpeCap - OUTPERFORM_RPE_MARGIN) return null;

  // What DPR suggested going into that session. The replay skips its own
  // outperformance check — one level is enough to know what was suggested.
  const before = decideCore(
    {
      ...input,
      sessions: input.sessions.filter((s) => s.date < latest.date),
      estimateSessions: input.estimateSessions?.filter((s) => s.date < latest.date),
      now: latest.date,
      fallbackWeight: null,
    },
    false,
  );
  if (before.call === "insufficient" || before.weight === null) return null;
  const suggested = before.weight;

  const top = latest.topWeight;
  const heavier =
    top >= suggested + increment && latest.topSets.every((set) => set.reps >= repRange.low);
  const moreReps = top >= suggested && latest.topSets.every((set) => set.reps > repRange.high);
  if (!heavier && !moreReps) return null;

  const target = estimate
    ? e1rmTargetWeight(estimate.e1rm, repRange.low, preset.rpeCap, input.rpeBias)
    : e1rmTargetWeight(summaryE1rm(latest), repRange.low, preset.rpeCap);
  const floor = roundToIncrement(top + jumpFor(top, preset, increment), increment);
  const ceiling = roundToIncrement(top * (1 + OUTPERFORM_MAX_JUMP_PCT), increment, "down");
  const weight = Math.max(floor, Math.min(ceiling, roundToIncrement(target, increment, "down")));
  return { suggested, weight };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * The weight PRP holds a lift at (issue #938) after a session lifted lighter
 * than PRP asked: the higher of the rounded median top weight of its recent
 * non-light sessions (`STAY_TUNING`, stopping at a layoff) and the weight
 * before the drop, so a lift that was climbing keeps its latest weight. It
 * never goes under what was last lifted (going heavier is progress) or over
 * what PRP asked for going into that session, so PRP's own DOWN or EASE
 * stands. A drop right after a miss, or a miss at the lighter weight, keeps
 * the lighter weight. `depth` bounds the replays of earlier calls.
 */
function stayWeight(
  input: DecideInput,
  decisive: readonly Summary[],
  eligible: readonly Summary[],
  increment: number,
  depth: number,
): number {
  const judged = eligible[0] as Summary;
  const lifted = judged.topWeight;
  const before = eligible[1];
  if (!before || depth >= STAY_TUNING.windowSessions) return lifted;
  if (isMiss(judged, input.repRange)) return lifted;
  if (before.topWeight > lifted && isMiss(before, input.repRange)) return lifted;
  const newest = decisive[0] as Summary;
  const layoff = LAYOFF_REENTRY[LAYOFF_REENTRY.length - 1]?.minDays ?? Number.POSITIVE_INFINITY;
  const window: Summary[] = [];
  for (const s of decisive) {
    if (window.length >= STAY_TUNING.windowSessions) break;
    if (daysBetween(s.date, newest.date) > STAY_TUNING.windowDays) break;
    const after = window[window.length - 1];
    if (after && daysBetween(s.date, after.date) >= layoff) break;
    window.push(s);
  }
  const prior = daysBetween(before.date, judged.date) < layoff ? before.topWeight : 0;
  const usual = Math.max(
    roundToIncrement(median(window.map((s) => s.topWeight)), increment),
    prior,
  );
  if (usual <= lifted) return lifted;
  // What PRP asked for going into the lighter session.
  const asked = decideCore(
    {
      ...input,
      sessions: input.sessions.filter((s) => s.date < judged.date),
      estimateSessions: input.estimateSessions?.filter((s) => s.date < judged.date),
      now: judged.date,
      fallbackWeight: null,
    },
    false,
    depth + 1,
  );
  if (asked.weight === null) return lifted;
  return Math.max(lifted, Math.min(usual, asked.weight));
}

export function decideNextWeight(input: DecideInput): DprDecision {
  return decideCore(input, true);
}

function decideCore(input: DecideInput, detectOutperformance: boolean, depth = 0): DprDecision {
  const { topSetOnly } = rulesFor(input);
  const filter = runE1rmFilter(input.estimateSessions ?? input.sessions, {
    now: input.now,
    experience: input.experience,
    rpeBias: input.rpeBias,
    injured: input.injured,
    repRange: input.repRange,
    tempo: input.tempo ?? null,
    topSetOnly,
  });
  const summaries = summarizeAll(input, topSetOnly, depth);
  return {
    ...decideCall(input, summaries, detectOutperformance, filter.estimate, filter.steps, depth),
    last: lastSession(summaries),
    estimate: filter.estimate,
  };
}

/** The newest non-light session's top sets (a light day doesn't make the call). */
function lastSession(summaries: readonly Summary[]): DprLastSession | null {
  const s = summaries.find((x) => !x.light) ?? summaries[0];
  if (!s) return null;
  return {
    date: s.date,
    weight: s.topWeight,
    sets: s.topSets.length,
    reps: Math.min(...s.topSets.map((set) => set.reps)),
    rpe: s.loggedRpe,
  };
}

function decideCall(
  input: DecideInput,
  summaries: readonly Summary[],
  detectOutperformance: boolean,
  estimate: E1rmEstimate | null,
  steps: readonly EstimateStep[],
  depth: number,
): DprDecision {
  const { repRange, increment, now } = input;
  const rules = rulesFor(input);
  const { preset } = rules;
  const fallback = input.fallbackWeight ?? null;
  // Where reps restart after a change of weight: a load-first top set keeps its target.
  const startReps = rules.mode === "load" ? loadTargetReps(repRange) : repRange.low;

  if (summaries.length === 0) {
    return {
      call: "insufficient",
      weight: fallback,
      previousWeight: null,
      targetReps: fallback === null ? null : startReps,
      reason: "No history yet",
      streak: 0,
    };
  }

  // A light day (issue #235) still counts as training for layoff purposes,
  // but decisions are made from the other sessions, so going light can't
  // reset a streak or drag the working weight down.
  const latest = summaries[0] as Summary;
  const decisive = summaries.some((s) => !s.light) ? summaries.filter((s) => !s.light) : summaries;
  const latestDecisive = decisive[0] as Summary;
  const eligible = checkRpe(
    decisive.filter((s) => s.eligible),
    steps,
  );
  const latestEligible = eligible[0];
  // Learn from what was actually lifted, including user overrides, except a
  // lighter session than PRP asked for: that holds at the usual weight.
  const lifted = latestEligible?.topWeight ?? latestDecisive.topWeight;
  const current = latestEligible ? stayWeight(input, decisive, eligible, increment, depth) : lifted;

  const gapDays = daysBetween(latest.date, now);
  const reentry = LAYOFF_REENTRY.find((r) => gapDays >= r.minDays);
  if (reentry) {
    return {
      call: "reenter",
      weight: roundToIncrement(current * (1 - reentry.pct), increment, "down"),
      previousWeight: current,
      targetReps: startReps,
      reason: `${gapDays} days off — easing back in ${Math.round(reentry.pct * 100)}%`,
      streak: 0,
    };
  }

  if (!latestEligible) {
    return {
      call: "insufficient",
      weight: latestDecisive.topWeight,
      previousWeight: latestDecisive.topWeight,
      targetReps: null,
      reason: "Add RPE for PRP",
      streak: 0,
    };
  }

  if (current !== lifted) {
    // Lifted lighter than PRP asked: STAY at the usual weight, aiming for the
    // reps last done there.
    const atUsual = eligible.find((s) => s.topWeight === current);
    const usualReps = atUsual ? Math.min(...atUsual.topSets.map((set) => set.reps)) : startReps;
    return {
      call: "hold",
      weight: current,
      previousWeight: current,
      targetReps: Math.min(repRange.high, Math.max(repRange.low, usualReps)),
      reason: `Went lighter last time (${formatNumber(lifted)}) — staying at ${formatNumber(current)}`,
      streak: 0,
    };
  }

  // Decisions only look at sessions the latest eligible weight was lifted at,
  // so a change of weight (an increase, a deload, an override) resets both
  // streaks.
  const contiguous = eligible.slice(
    0,
    leadingCount(eligible, (s) => s.topWeight === current),
  );
  const skippedNote = latestDecisive.eligible ? "" : " · Add RPE for PRP";
  const note = rpeNote(latestEligible) + skippedNote;

  const outperformed = detectOutperformance
    ? outperformance(latestEligible, input, rules, estimate)
    : null;
  if (outperformed) {
    return {
      call: "increase",
      weight: outperformed.weight,
      previousWeight: current,
      targetReps: startReps,
      reason: `Beat PRP's ${formatNumber(outperformed.suggested)} with ${describe(latestEligible)} — stronger than your history shows${skippedNote}`,
      streak: 1,
    };
  }

  const qualifyingStreak = leadingCount(contiguous, (s) => qualifies(s, repRange, rules));
  if (qualifyingStreak >= preset.qualifyingSessions) {
    const inARow = preset.qualifyingSessions > 1 ? ` (${qualifyingStreak} in a row)` : "";
    return {
      call: "increase",
      weight: roundToIncrement(current + jumpFor(current, preset, increment), increment),
      previousWeight: current,
      targetReps: startReps,
      reason: `Hit ${describe(latestEligible)}${inARow}${note}`,
      streak: qualifyingStreak,
    };
  }

  const missStreak = leadingCount(contiguous, (s) => isMiss(s, repRange));
  if (missStreak >= preset.deloadAfterMisses) {
    return {
      call: "deload",
      weight: roundToIncrement(current * (1 - DELOAD_PCT), increment, "down"),
      previousWeight: current,
      targetReps: startReps,
      reason: `Missed ${missStreak} in a row — deload ${Math.round(DELOAD_PCT * 100)}%${note}`,
      streak: missStreak,
    };
  }

  const lastReps = Math.min(...latestEligible.topSets.map((s) => s.reps));
  const clampReps = (reps: number) => Math.min(repRange.high, Math.max(repRange.low, reps));
  const needed = upReps(repRange, rules);
  const repPr = repPrNote(latestEligible, eligible.slice(1));
  const last = `${describe(latestEligible)}${repPr}`;
  let reason: string;
  let streak: number;
  let targetReps: number;
  if (missStreak > 0) {
    reason = `Missed ${describe(latestEligible)} — holding (${missStreak}/${preset.deloadAfterMisses})`;
    streak = missStreak;
    targetReps = clampReps(lastReps);
  } else if (qualifyingStreak > 0) {
    reason = `Hit ${last} — ${qualifyingStreak}/${preset.qualifyingSessions} to go up`;
    streak = qualifyingStreak;
    targetReps = needed;
  } else if (latestEligible.rpeCheck === "high") {
    reason = `${last} — RPE looks high vs your history, holding`;
    streak = 0;
    targetReps = clampReps(lastReps);
  } else if (latestEligible.topSets.every((s) => s.reps >= needed)) {
    reason = `Hit ${last} — RPE over ${formatNumber(rpeCapFor(latestEligible, preset))} cap, holding`;
    streak = 0;
    targetReps = needed;
  } else {
    // Double progression: add a rep each session until every set hits the
    // top. Today's rep target is `targetReps`; the reason says what last time
    // was and what moves the lift UP, at the weight it's judged at (issue #712).
    // A load-first top set aims straight for its target instead (issue #908).
    targetReps = rules.mode === "load" ? needed : clampReps(lastReps + 1);
    const inARow =
      preset.qualifyingSessions > 1 ? `, ${preset.qualifyingSessions} sessions in a row,` : "";
    const sets = rules.topSetOnly ? "the top set" : "every set";
    reason = `${last} last time. Get ${needed} reps on ${sets} at ${formatNumber(current)} (RPE ${formatNumber(preset.rpeCap)} or less)${inARow} to go UP`;
    streak = 0;
  }
  return {
    call: "hold",
    weight: current,
    previousWeight: current,
    targetReps,
    reason:
      reason + (latestEligible.rpeCheck === "high" ? "" : rpeNote(latestEligible)) + skippedNote,
    streak,
  };
}

/**
 * A rep PR at the current load (issue #908): the latest session's fewest
 * top-set reps beat every earlier session at that weight, e.g. " (+1 rep)".
 * Empty the first time at a weight, or with no gain.
 */
function repPrNote(latest: Summary, earlier: readonly Summary[]): string {
  const reps = (s: Summary) => Math.min(...s.topSets.map((set) => set.reps));
  const before = earlier.filter((s) => s.topWeight === latest.topWeight).map(reps);
  if (before.length === 0) return "";
  const gain = reps(latest) - Math.max(...before);
  return gain > 0 ? ` (+${gain} ${gain === 1 ? "rep" : "reps"})` : "";
}

export interface DecisionLogEntry {
  /** The session the call was made after. */
  sessionDate: Date;
  decision: DprDecision;
}

/**
 * Replays history and returns the call DPR made after each session, newest
 * first. Each call is judged as of the next session's date (so a layoff
 * before it shows up as a re-entry), and the latest as of `now`.
 */
export function decisionLog(
  sessions: readonly DprSession[],
  options: Omit<DecideInput, "sessions">,
): DecisionLogEntry[] {
  const newestFirst = [...sessions].sort((a, b) => b.date.getTime() - a.date.getTime());
  const entries: DecisionLogEntry[] = [];
  for (let i = 0; i < newestFirst.length; i++) {
    const session = newestFirst[i] as DprSession;
    const next = newestFirst[i - 1];
    entries.push({
      sessionDate: session.date,
      decision: decideNextWeight({
        ...options,
        sessions: newestFirst.slice(i),
        estimateSessions: options.estimateSessions?.filter((s) => s.date <= session.date),
        now: next?.date ?? options.now,
      }),
    });
  }
  return entries;
}

export interface RoutineRepRangeSource {
  exerciseId: string;
  targetRepsLow: number | null;
  targetRepsHigh: number | null;
  /** When the owning routine was last updated — "most recent" is by this. */
  updatedAt: Date;
}

function rangeOf(source: {
  targetRepsLow: number | null;
  targetRepsHigh: number | null;
}): RepRange | null {
  const { targetRepsLow: low, targetRepsHigh: high } = source;
  if (low === null && high === null) return null;
  const lo = low ?? high ?? 0;
  const hi = high ?? low ?? 0;
  if (lo <= 0 || hi <= 0) return null;
  return { low: Math.min(lo, hi), high: Math.max(lo, hi) };
}

/**
 * The rep range a routine sets for a lift: the routine being run's, else the
 * most recently updated routine containing the lift. Null when none does.
 */
export function routineRepRange(
  exerciseId: string,
  routineExercise?: { targetRepsLow: number | null; targetRepsHigh: number | null } | null,
  history: readonly RoutineRepRangeSource[] = [],
): RepRange | null {
  const own = routineExercise ? rangeOf(routineExercise) : null;
  if (own) return own;

  const recent = history
    .filter((h) => h.exerciseId === exerciseId)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  for (const source of recent) {
    const range = rangeOf(source);
    if (range) return range;
  }
  return null;
}

/**
 * The rep range DPR tracks a lift at: the routine's (`routineRepRange`), else
 * the default: the lift's profile range (issue #908), or 6–10, or the user's
 * own `defaultRange`.
 */
export function resolveRepRange(
  exerciseId: string,
  routineExercise?: { targetRepsLow: number | null; targetRepsHigh: number | null } | null,
  history: readonly RoutineRepRangeSource[] = [],
  defaultRange: RepRange = DPR_DEFAULT_REP_RANGE,
): RepRange {
  return (
    routineRepRange(exerciseId, routineExercise, history) ?? {
      low: defaultRange.low,
      high: defaultRange.high,
    }
  );
}

export interface DprHistoryEntry extends DprSession {
  exerciseId: string;
  repRange: RepRange;
  /** No routine set the range, so it's the default and moves with the lift's profile. */
  rangeFromDefault?: boolean;
  /**
   * The tempo this session's lift was done at (issue #916), as saved on the
   * session exercise. Absent or null is no tempo; PRP keys history on it.
   */
  tempo?: string | null;
}

/**
 * One (exercise, rep range, tempo)'s sessions, newest first (issue #916).
 * `tempo` is null for a lift with none, which is also every session logged
 * before tempo existed, so those keep their history.
 */
export function sessionsForKey(
  history: readonly DprHistoryEntry[],
  exerciseId: string,
  range: RepRange,
  tempo: string | null = null,
): DprSession[] {
  return history
    .filter(
      (h) =>
        h.exerciseId === exerciseId &&
        h.repRange.low === range.low &&
        h.repRange.high === range.high &&
        tempoKey(h.tempo) === tempoKey(tempo),
    )
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .map(({ date, sets, intensity }) => ({ date, sets, intensity }));
}
