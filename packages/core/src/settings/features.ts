import type { AccountSettings } from "../workouts/rows";
import { DEFAULT_SETTINGS } from "./defaults";

type FeatureSettings = Pick<AccountSettings, "advancedFeatures" | "dprEnabled" | "showRpe">;

/**
 * Whether the set table shows the RPE column (issues #464, #640): its own
 * switch on Settings → Advanced, and not Simple mode. PRP keeps it either
 * way: PRP reads its calls from RPE, so it always needs it. A settings row
 * cached before either setting existed counts as on.
 */
export function showsRpe(settings: FeatureSettings): boolean {
  return (settings.advancedFeatures !== false && settings.showRpe !== false) || settings.dprEnabled;
}

/** Whether the pace tracker card shows during a workout: its own switch, and not Simple mode. */
export function showsPaceTracker(
  settings: Pick<AccountSettings, "advancedFeatures" | "showPaceTracker">,
): boolean {
  return settings.advancedFeatures !== false && settings.showPaceTracker !== false;
}

/**
 * Whether a big lift shows its strength-standard weights (Beginner,
 * Intermediate…) under the set table (issue #640).
 */
export function showsStrengthHints(
  settings: Pick<AccountSettings, "advancedFeatures" | "showStrengthHints">,
): boolean {
  return settings.advancedFeatures !== false && settings.showStrengthHints !== false;
}

/**
 * Whether a set's number opens the warm-up / working / failure menu (issue
 * #640). Off, every new set logs as working; warm-up sets an exercise or
 * routine adds still show as W.
 */
export function showsSetTypes(
  settings: Pick<AccountSettings, "advancedFeatures" | "showSetTypes">,
): boolean {
  return settings.advancedFeatures !== false && settings.showSetTypes !== false;
}

/** Whether rest stats ("Rest avg 1:32 (target 2:00)") and per-set rest tags show (issue #640). */
export function showsRestStats(
  settings: Pick<AccountSettings, "advancedFeatures" | "showRestStats">,
): boolean {
  return settings.advancedFeatures !== false && settings.showRestStats !== false;
}

/**
 * Whether Volume by muscle opens groups into muscles and heads, and its map
 * shades the finer surfaces (issue #876): its own switch, and not Simple mode.
 */
export function showsMuscleDetail(
  settings: Pick<AccountSettings, "advancedFeatures" | "showMuscleDetail">,
): boolean {
  return settings.advancedFeatures !== false && settings.showMuscleDetail !== false;
}

/** Whether Profile → Injuries shows the exercise rules editor (issue #724); rules apply either way. */
export function showsInjuryRules(
  settings: Pick<AccountSettings, "advancedFeatures" | "showInjuryRules">,
): boolean {
  return settings.advancedFeatures !== false && settings.showInjuryRules !== false;
}

/**
 * Whether open injuries bend PRP (issue #731): a light day while an injury
 * hits a lift, EASE after it heals, and a rule's weight cap or rep range.
 * Off, PRP runs as if no injury were open. Not tied to Simple mode, since
 * injuries are a core feature; a row cached before it existed counts as on.
 */
export function injuriesAffectPrp(settings: Pick<AccountSettings, "injuriesAffectPrp">): boolean {
  return settings.injuriesAffectPrp !== false;
}

/**
 * Whether workouts show an injury's go light / swap / skip suggestion and
 * rule note, and Replace sorts swaps for it (issue #731). The injury icon and
 * the pain check-in stay either way. Holds in Simple mode too.
 */
export function showsInjuryHints(settings: Pick<AccountSettings, "showInjuryHints">): boolean {
  return settings.showInjuryHints !== false;
}

/**
 * Whether the working set timer (issue #634) shows during a workout: Start
 * set / End set, timing each set, and the set times in summaries and
 * history. Off by default, so unlike the other switches a settings row
 * cached before it existed counts as off.
 */
export function showsSetTimer(
  settings: Pick<AccountSettings, "advancedFeatures" | "showSetTimer">,
): boolean {
  return settings.advancedFeatures !== false && settings.showSetTimer === true;
}

/**
 * Whether tempo (issue #845) shows: the routine editor's tempo field and the
 * tempo line in workouts and history. Off by default; tempos already saved
 * are kept while it's off. A settings row cached before it existed counts as
 * off.
 */
export function showsTempo(
  settings: Pick<AccountSettings, "advancedFeatures" | "showTempo">,
): boolean {
  return settings.advancedFeatures !== false && settings.showTempo === true;
}

/**
 * Whether tempo cues (issue #846) call out a tempo during a set. The set
 * timer enables them: they need Start set and End set, and tempo itself, so
 * all three switches must be on. Turning the set timer or tempo off keeps the
 * saved cue choices for when they come back.
 */
export function showsTempoCues(
  settings: Pick<AccountSettings, "advancedFeatures" | "showSetTimer" | "showTempo" | "tempoCues">,
): boolean {
  return showsSetTimer(settings) && showsTempo(settings) && settings.tempoCues === true;
}

/**
 * Whether partner mode (issue #891) is offered during a workout: add a
 * training partner and log their sets beside yours. Off by default, so a
 * settings row cached before it existed counts as off.
 */
export function showsPartnerMode(
  settings: Pick<AccountSettings, "advancedFeatures" | "showPartnerMode">,
): boolean {
  return settings.advancedFeatures !== false && settings.showPartnerMode === true;
}

/**
 * Whether to open the setup walkthrough on launch (issue #464): only for a
 * settings row the server sent with `onboardedAt` null, i.e. a new account.
 * No cached row yet (first fetch still in flight), or one cached before the
 * field existed (undefined), never counts.
 */
export function needsSetup(row: Pick<AccountSettings, "onboardedAt"> | undefined): boolean {
  return row !== undefined && row.onboardedAt === null;
}

/**
 * Minutes of no activity before a workout ends by itself (issue #648), or
 * null with auto-end off. Not an Advanced switch: it applies in Simple mode
 * too. A settings row cached before the setting existed gets the default.
 */
export function autoEndWorkoutMinutes(
  settings: Pick<AccountSettings, "autoEndWorkoutMinutes">,
): number | null {
  const minutes = settings.autoEndWorkoutMinutes;
  return minutes === undefined ? DEFAULT_SETTINGS.autoEndWorkoutMinutes : minutes;
}

/** Settings → Workout's default set count (issue #992); 3 for a row cached before it existed. */
export function defaultSetCount(settings: Pick<AccountSettings, "defaultSetCount">): number {
  return settings.defaultSetCount ?? DEFAULT_SETTINGS.defaultSetCount;
}

/**
 * Whether the PRP page shows each focused lift's tier picker (issue #907):
 * only in Advanced. Tiers are inferred either way.
 */
export function showsPrpTiers(
  settings: Pick<AccountSettings, "advancedFeatures" | "dprEnabled">,
): boolean {
  return settings.advancedFeatures !== false && settings.dprEnabled;
}

/**
 * Whether the PRP page and the exercise ⋯ menu offer pin and skip for a
 * lift (issue #911): only in Advanced. The rotation runs either way.
 */
export function showsPrpRotation(
  settings: Pick<AccountSettings, "advancedFeatures" | "dprEnabled">,
): boolean {
  return settings.advancedFeatures !== false && settings.dprEnabled;
}

/**
 * Whether PRP setup offers a fixed 6, 8 or 12-week block (issue #917): only
 * in Advanced. Otherwise every new block is a rolling phase.
 */
export function showsPrpBlockLength(settings: Pick<AccountSettings, "advancedFeatures">): boolean {
  return settings.advancedFeatures !== false;
}

/**
 * Whether the PRP page offers a stalled lift's plateau rung with Accept /
 * Not now, and End on a running one (issue #914): only in Advanced. A rung
 * accepted elsewhere (MCP) still runs in Simple mode.
 */
export function showsPrpPlateau(
  settings: Pick<AccountSettings, "advancedFeatures" | "dprEnabled">,
): boolean {
  return settings.advancedFeatures !== false && settings.dprEnabled;
}

/**
 * Whether a cable or machine lift's card shows its stack (issue #852): with
 * PRP on, which is what uses it, and not in Simple mode. Targets land on the
 * learned weights either way.
 */
export function showsMachineWeights(
  settings: Pick<AccountSettings, "advancedFeatures" | "dprEnabled">,
): boolean {
  return settings.advancedFeatures !== false && settings.dprEnabled;
}
