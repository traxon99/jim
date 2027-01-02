import {
  COMMENT_MAX_LENGTH,
  DPR_GOALS,
  GARMIN_CARDIO_KINDS,
  INJURY_RULE_EFFECTS,
  INJURY_RULE_NOTE_MAX,
  INJURY_RULE_REPS_MAX,
  LIFT_TIERS,
  MAX_AUTO_END_MINUTES,
  MEASUREMENT_KINDS,
  MIN_AUTO_END_MINUTES,
  PAIN_MAX,
  PAIN_MIN,
  PROGRESSION_TYPES,
  REACTION_EMOJI,
  REACTION_KINDS,
  RPE_MAX,
  RPE_MIN,
  SET_COUNT_MAX,
  SET_COUNT_MIN,
  SICK_DAY_NOTE_MAX,
} from "@jim/core";
import {
  accentColorEnum,
  cardStyleEnum,
  colorSchemeEnum,
  dprAggressivenessEnum,
  dprExperienceEnum,
  fontFamilyEnum,
  forceEnum,
  levelEnum,
  mechanicEnum,
  muscleEnum,
  muscleTargetEnum,
  prKindEnum,
  programModeEnum,
  setKindEnum,
  sexEnum,
  tempoCueStyleEnum,
  trackingTypeEnum,
  unitsEnum,
} from "@jim/db";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { UserContext } from "./context.js";
import { recordToolErrors } from "./telemetry.js";
import { toolErrorMessage } from "./tool-error.js";
import { guardWriteTools } from "./tool-scopes.js";
import {
  adminAuditLog,
  adminFailures,
  adminFeedback,
  adminGetUser,
  adminHealth,
  adminLiftingReport,
  adminListUsers,
  adminOverview,
  adminPerformance,
  adminRequestReset,
  adminRequestUpdate,
  adminSendPasswordReset,
  adminSetUserRole,
  adminSetUserSignIn,
  adminUpdateUserProfile,
  adminUpdateUserSettings,
} from "./tools/admin.js";
import { deleteBodyMeasurement, logBodyMeasurement } from "./tools/body-measurements-write.js";
import {
  addComment,
  deleteComment,
  listComments,
  listFriendActivity,
  reactToComment,
  reactToWorkout,
} from "./tools/comments.js";
import { createRoutine } from "./tools/create-routine.js";
import { deleteRoutine } from "./tools/delete-routine.js";
import { deleteWorkout } from "./tools/delete-workout.js";
import { dprStatus } from "./tools/dpr-status.js";
import { editWorkout } from "./tools/edit-workout.js";
import { exerciseHistory } from "./tools/exercise-history.js";
import {
  listExercisePreferences,
  setExercisePreferenceTool,
} from "./tools/exercise-preferences.js";
import {
  getGarminActivities,
  getGarminStatus,
  getReadiness,
  getWorkoutHeartRate,
  removeGarminActivityTool,
  setGarminActivityWorkoutTool,
  updateGarminSettings,
} from "./tools/garmin.js";
import { getBodyMeasurements } from "./tools/get-body-measurements.js";
import { getPrs } from "./tools/get-prs.js";
import { getRoutine } from "./tools/get-routine.js";
import { getWorkout } from "./tools/get-workout.js";
import { deleteGymCard, listGymCards } from "./tools/gym-cards.js";
import { createGym, deleteGym, findPlaces, listGyms, updateGym } from "./tools/gyms.js";
import {
  clearInjuryExerciseRule,
  deleteInjury,
  healInjury,
  listInjuries,
  logPain,
  reportInjury,
  setInjuryExerciseRule,
} from "./tools/injuries.js";
import { listMuscles } from "./tools/list-muscles.js";
import { listRoutines } from "./tools/list-routines.js";
import { listWorkouts } from "./tools/list-workouts.js";
import { DEFAULT_DURATION_MINUTES, logPastWorkout } from "./tools/log-past-workout.js";
import { mergeExercises } from "./tools/merge-exercises.js";
import { listOneOffWorkouts, saveOneOffAsRoutine } from "./tools/one-off.js";
import { createProgram, deleteProgram, listPrograms, updateProgram } from "./tools/programs.js";
import { setPrpFocus } from "./tools/prp-focus.js";
import { endPrpPhase, renewPrpPhase, setPrpVolumeMode, startPrpPhase } from "./tools/prp-phase.js";
import { applyPrpPlateauStep } from "./tools/prp-plateau.js";
import { setPrpRotation } from "./tools/prp-rotation.js";
import { setPrpGoal, setPrpTier } from "./tools/prp-tiers.js";
import { scheduleDateSchema, scheduleWorkout } from "./tools/schedule-workout.js";
import { cancelScheduledWorkout, listScheduledWorkouts } from "./tools/scheduled-workouts.js";
import { searchExercisesTool } from "./tools/search-exercises.js";
import { getSettings, updateSettings } from "./tools/settings.js";
import { listSickDays, markSickDays, unmarkSickDays } from "./tools/sick-days.js";
import { getStravaStatus, postWorkoutToStrava, setStravaAutoPost } from "./tools/strava.js";
import { setTempo } from "./tools/tempo.js";
import {
  DEFAULT_GAP_DAYS,
  DEFAULT_RAPID_SET_SECONDS,
  DEFAULT_STALE_WEEKS,
  GET_SETS_DEFAULT_LIMIT,
  GET_SETS_MAX_LIMIT,
  INSIGHT_RANGE_MAX_DAYS,
  dataQualityFlags,
  getSets,
  progressDecompositionTool,
  repeatedTargetTrendsTool,
  trainingContext,
} from "./tools/training-insights.js";
import { updateRoutine } from "./tools/update-routine.js";
import { upsertExercise } from "./tools/upsert-exercise.js";
import { volumeReport } from "./tools/volume-report.js";
import { createWarmup, listWarmupTemplates } from "./tools/warmups.js";
import { MAX_SUMMARY_WEEKS, weeklySummary } from "./tools/weekly-summary.js";
import { setWeightStep } from "./tools/weight-step.js";

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function toolError(error: unknown) {
  return { content: [{ type: "text" as const, text: toolErrorMessage(error) }], isError: true };
}

/**
 * Wraps a tool's work: its result goes back as JSON, and anything it throws
 * comes back as a tool error rather than crashing the request (#556).
 */
function handle<A extends unknown[]>(run: (...args: A) => Promise<unknown>) {
  return async (...args: A) => {
    try {
      return json(await run(...args));
    } catch (error) {
      return toolError(error);
    }
  };
}

/** Shared by every write tool (#245). Destructive tools (merges and deletes) pass `true`. */
function dryRunParam(defaultValue: boolean) {
  return z
    .boolean()
    .default(defaultValue)
    .describe(
      "When true, runs every check and returns exactly what would be written (ids are provisional), then rolls back without writing anything. Call with true first, show the user the preview, then call again with false to commit.",
    );
}

const PREVIEW_HINT = " Preview with dry_run: true before committing.";

/** The set flag PRP's calibration requests ask for (issue #912). */
const CALIBRATION_HINT =
  "A calibration set: the low-rep top set near failure PRP asked for in dpr_status (nextCall.calibration), logged with its RPE. PRP's e1RM estimate and RPE-bias learning weigh it most.";

/** How deep a volume report breaks each muscle group down (issue #876). */
const DETAIL_PARAM = z
  .enum(["group", "muscle", "head"])
  .optional()
  .describe(
    'Default "group". "muscle" adds muscleDetail: each group\'s muscles (list_muscles) with sets and volume, plus an "other" row for work tagged no deeper. "head" also nests heads (e.g. front/side/rear delt). A muscle counts a set once, so muscles don\'t add up to their group',
  );
// Exercise preference (issue #795): what the phone's smart workout and generator do too.
const PREFERENCE_HINT =
  " When choosing exercises, respect the user's preferences (list_exercise_preferences, or `preference` in search_exercises): favour liked ones and never pick a disliked one unless the user names it.";

const repSchemeSchema = z.object({
  sets: z.number().int().positive(),
  reps: z.number().int().positive(),
});

const progressionRuleSchema = z.object({
  type: z
    .enum(PROGRESSION_TYPES)
    .describe(
      "linear: hit the target reps on every set, then add `increment`. double: work up to the top of the rep range on every set, then add `increment` and restart at the bottom. reps_sum: add `increment` once the working sets' reps total `repsSumTarget`.",
    ),
  increment: z.number().positive().describe("Weight added after a success, in the user's units"),
  stages: z
    .array(repSchemeSchema)
    .min(1)
    .optional()
    .describe(
      "linear only: rep schemes to step through on a failed session at the same weight, e.g. GZCLP T1 [5×3, 6×2, 10×1]. Failing the last one counts toward the deload, which returns to the first.",
    ),
  repsSumTarget: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "reps_sum only: total reps to go up, e.g. 55 for GZCLP T3's 3×15+ (25 on the last set). Default sets × top of the rep range.",
    ),
  deload: z
    .object({
      afterFailures: z.number().int().positive(),
      pct: z.number().positive().lt(1).describe("Fraction to drop, e.g. 0.15"),
    })
    .optional()
    .describe("After this many failed sessions in a row, drop the weight by pct"),
});

const routineExerciseSchema = z.object({
  exercise: z.string().describe("Exercise name or id"),
  targetSets: z.number().int().positive().optional(),
  targetRepsLow: z.number().int().positive().optional(),
  targetRepsHigh: z.number().int().positive().optional(),
  targetRestSeconds: z.number().int().nonnegative().optional(),
  targetDurationSeconds: z.number().int().positive().optional(),
  targetWeight: z
    .number()
    .nonnegative()
    .optional()
    .describe("Starting weight, in the user's units"),
  supersetGroup: z.number().int().optional(),
  notes: z.string().optional(),
  tempo: z
    .string()
    .nullable()
    .optional()
    .describe(
      'Tempo (issue #845): seconds lowering-pause-lifting, e.g. "3-1-1", with an optional fourth number for seconds between reps (issue #867), e.g. "3-1-1-2"; the lift can be X (explosive), e.g. "2-0-X". 0–20 each. Omit, null or "" for none. Saved whether or not the user has the Tempo switch on',
    ),
  progression: progressionRuleSchema
    .nullable()
    .optional()
    .describe(
      "Custom progression rule for this exercise (issue #255); omit or null for none. A lift can't have both a rule and PRP focus: setting a rule on a PRP-focused lift fails.",
    ),
});

/**
 * Builds a fresh `McpServer` bound to one request's already-verified user
 * (see index.ts) — cheap (tool registration is just populating maps), and
 * it keeps every tool's DB access scoped to that one user without threading
 * `extra.authInfo` through every handler.
 */
export function createMcpServer(context: UserContext): McpServer {
  const server = new McpServer({ name: "jim", version: "0.1.0" });
  // A read-only token gets the read-only error from every write tool (#736).
  guardWriteTools(server, context.scope ?? "read_write");
  // Unexpected tool failures go to the admin Failures page (#809). Wraps
  // outside the scope guard, so a refused write isn't counted.
  recordToolErrors(server, context);

  server.registerTool(
    "list_workouts",
    {
      title: "List workouts",
      description:
        "Finished workout sessions with summary stats (volume, duration, PR count) and the gym each was at.",
      inputSchema: {
        from: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("ISO date/time lower bound"),
        to: z.string().datetime({ offset: true }).optional().describe("ISO date/time upper bound"),
        limit: z.number().int().positive().max(100).optional(),
      },
    },
    handle((input) => listWorkouts(context, input)),
  );

  server.registerTool(
    "get_workout",
    {
      title: "Get workout",
      description:
        "Full detail for one workout session: every exercise, every set (with rest taken vs target, and for a GPS-tracked run `splitSeconds`, the seconds each full mile or km took), PRs achieved (each set's `prKinds`, or its `windowPr`: a 30, 60 or 90 day PR, the longest window whose every earlier set it beat while trailing the all-time best, with that best and when it was set), the session's intensity pick, the gym it was at, each exercise's `prpSuggestion` (what PRP suggested when its rows were prefilled: call, weight, target reps, RPE cap, rep range, preset and engine version), and `partner`: a training partner's name and sets when partner mode logged them (never part of the user's own stats).",
      inputSchema: { sessionId: z.string().describe("Session id") },
    },
    handle(({ sessionId }) => getWorkout(context, sessionId)),
  );

  server.registerTool(
    "exercise_history",
    {
      title: "Exercise history",
      description:
        "Every set logged for one exercise over time (with rest taken vs target; cardio sets carry distance, time and, when GPS tracked them, `splitSeconds` per full mile or km), plus its per-session estimated-1RM series and its predicted 1RM (from RPE, reps, recent PRs, recency, consistency and trend, with trend per week and confidence) and the prediction after each session.",
      inputSchema: {
        exercise: z.string().describe("Exercise name or id"),
        from: z.string().datetime({ offset: true }).optional(),
        to: z.string().datetime({ offset: true }).optional(),
      },
    },
    handle((input) => exerciseHistory(context, input)),
  );

  server.registerTool(
    "get_prs",
    {
      title: "Get personal records",
      description: "Current personal records, optionally filtered by exercise and/or kind.",
      inputSchema: {
        exercise: z.string().optional().describe("Exercise name or id"),
        kind: z.enum(prKindEnum.enumValues).optional(),
      },
    },
    handle((input) => getPrs(context, input)),
  );

  server.registerTool(
    "get_body_measurements",
    {
      title: "Get body measurements",
      description:
        "Read-only. Bodyweight, body fat % and circumferences (neck, chest, waist, hips, arms, thighs, calves) logged over time, oldest first, grouped by kind with the latest value and the change across the range. Bodyweight also has `likely`: the 7-day average give or take scale error and water swing, the shaded range the phone's chart draws. Weigh-ins from a Garmin scale say so in `source`, and are left out until the user shares Garmin data with Claude in the app. Weights are in the user's units, lengths in inches (lb users) or centimetres (kg users).",
      inputSchema: {
        kinds: z.array(z.enum(MEASUREMENT_KINDS)).optional().describe("Only these kinds"),
        from: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("ISO date/time lower bound"),
        to: z.string().datetime({ offset: true }).optional().describe("ISO date/time upper bound"),
      },
    },
    handle((input) => getBodyMeasurements(context, input)),
  );

  server.registerTool(
    "list_routines",
    {
      title: "List routines",
      description:
        "Read-only. Every routine and warm-up you have, including ones never logged (one-off workouts are in list_one_off_workouts): id, name, folder, notes, kind (strength or warmup), the linked warm-up's id, exercise count, and when it was last performed. Use the id with get_routine, update_routine or schedule_workout.",
      inputSchema: {
        folder: z.string().optional().describe("Only routines in this folder (case-insensitive)"),
        query: z.string().optional().describe("Only routines whose name contains this text"),
      },
    },
    handle((input) => listRoutines(context, input)),
  );

  server.registerTool(
    "get_routine",
    {
      title: "Get routine",
      description:
        "Read-only. One routine's template: its exercises in order with target sets, reps, rest, duration, weight, superset group, notes and any custom progression rule. The exercises list is in the shape update_routine accepts, so it can be edited and passed straight back.",
      inputSchema: {
        routine: z.string().describe("Routine id, or its exact name (case-insensitive)"),
      },
    },
    handle((input) => getRoutine(context, input)),
  );

  server.registerTool(
    "dpr_status",
    {
      title: "PRP status",
      description:
        "Read-only. Whether PR Progression (PRP, formerly DPR) is on, the PRP goal (strength, size or both) of the block's program, the current training block (a rolling phase: rolling true, week, weeks so far, endsAt null and forecastAt its next deload week; or a fixed block with its endsAt; start, end and renew with start_prp_phase, end_prp_phase and renew_prp_phase), and for each focused lift: its tier (main, secondary or accessory, with the inferred tier and any override), its rep ranges, PRP's next call (increase / hold / deload / reenter / insufficient) with weight, target reps, target RPE (stay at or under), reason, and PRP's personal e1RM estimate for the lift with its 80% band and whether it is uncertain (a new lift, a layoff, a rep range or tempo change, an injury), the calibration set PRP asks for today when it is unsure (weight, rep range, RPE to stop at, whether it is a rep-out to failure, and why: uncertain, rpe_off, stale, returning; log it with calibration: true in log_past_workout or edit_workout), baseline / current / goal e1RM with on-track status (in a rolling phase the goal is a forecast at forecastAt from the estimate, goalIsForecast true), and the last 5 decisions. Also this week's PRP rotation: whether it rotates (a novice pushes every lift), how many lifts are pushed and whether that count is automatic, and per lift whether it is pushed (UP-eligible) or held, why (pinned, carried, rotation, all, held, skipped, disliked, injured, returning, deload, no_weight) and its rotation credit. Held lifts STAY at the same weight; a lift back from an injury (returning) is held until a calibration set. Per lift, stall: stalled (flat or falling e1RM over 3+ recent exposures against the expected weekly rate, RPE steady; weeks the rotation held it don't count) or fatigued (RPE up a point or more at the same load over 2-3 exposures, or stalled along with several lifts), with reason (flat, falling, rpe_drift, many_stalled), the observed and expected weekly e1RM rate, and repsLost at the newest load. Top-level fatigue: true when two or more lifts are fatigued or several stall together (reason lifts_fatigued or many_stalled). Top-level deload: deload weeks keep the load and cut working sets about 40% (setsKept 0.6, RPE 7 cap; nextCall.deloadWeek is true and the call is hold at the same weight, or deload when a miss already called it lighter). One comes every everyWeeks trained weeks (novice 6, intermediate 5, advanced 4) or sooner, from the 4th week, when fatigue fired before the week started; active and reason (scheduled, fatigue, block_end) for this week, next for the next scheduled week (null when the block ends first; its own deload week is offered at the end), weeksSince, and past deload weeks. Per lift, plateau: the plateau-ladder rung running now (active: range, variant, tempo or volume, with endsOn; during a variant rung nextCall is the variant's call), returning (just back from a rung, so its first sessions ask for a calibration set), and the next rung PRP suggests for a stall (suggestion) or why there is none (hold: not_stalled, active, settling, snoozed, none_fits); act on it with apply_prp_plateau_step.",
      inputSchema: {},
    },
    handle(() => dprStatus(context)),
  );

  // PRP focus (issue #887): the block editor's Focused lifts.
  server.registerTool(
    "set_prp_focus",
    {
      title: "Set PRP focus lifts",
      description: `Add or remove the current PRP block's focused lifts, as the PRP page's Focused lifts editor does. Any weighted lift can be added, any number of them; add_program_lifts adds every weighted lift in the block's program (else the active program) that has a recorded weight. An added lift gets a baseline and goal e1RM from its history as of now, at the block's preset and experience, and is appended after the others. Needs a running block (dpr_status shows it). Removing a lift drops its block goal (adding it back later starts a new baseline), so dry_run defaults to true: show the user the preview, then call again with dry_run: false.`,
      inputSchema: {
        add: z.array(z.string()).optional().describe("Exercise ids or names to focus"),
        remove: z.array(z.string()).optional().describe("Exercise ids or names to stop focusing"),
        add_program_lifts: z
          .boolean()
          .optional()
          .describe("Also add every program lift with a recorded weight"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, add_program_lifts, ...input }) =>
      setPrpFocus(context, { ...input, addProgramLifts: add_program_lifts, dryRun: dry_run }),
    ),
  );

  // PRP goal and lift tiers (issue #907).
  server.registerTool(
    "set_prp_goal",
    {
      title: "Set PRP goal",
      description:
        "Set what a program's PRP trains for, as the PRP page's and the program editor's Goal does: strength, size or both (the default). Omit program for the running PRP block's program, else the active one. The goal is stored on the program; dpr_status shows it. Calls don't change with it yet. Pass dry_run: true to preview.",
      inputSchema: {
        goal: z.enum(DPR_GOALS).describe("strength, size or both"),
        program: z.string().optional().describe("Program id or name; defaults to the PRP program"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => setPrpGoal(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_prp_rotation",
    {
      title: "Set PRP rotation",
      description:
        "Change which lifts PRP pushes, as the PRP page's Advanced pin and skip controls and the exercise menu do. Each week PRP pushes a few focused lifts (UP-eligible) and holds the rest (STAY at the same weight, a rep target inside the range, RPE 8 or under); dpr_status shows this week's pushed and held lifts. pin always pushes a lift, unpin stops that; skip holds a lift for this week only, unskip lifts that; count sets how many lifts are pushed (1 to 30, or auto for PRP's own number). Lifts to pin or skip must be focused in the running PRP block. Returns the week's pushed and held lifts as they come out. Pass dry_run: true to preview.",
      inputSchema: {
        pin: z.array(z.string()).optional().describe("Exercise ids or names to always push"),
        unpin: z.array(z.string()).optional().describe("Exercise ids or names to stop pinning"),
        skip: z.array(z.string()).optional().describe("Exercise ids or names to hold this week"),
        unskip: z
          .array(z.string())
          .optional()
          .describe("Exercise ids or names whose skip this week to lift"),
        count: z
          .union([z.number().int().min(1).max(30), z.literal("auto")])
          .optional()
          .describe("Pushed lifts per week, or auto"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => setPrpRotation(context, { ...input, dryRun: dry_run })),
  );

  // The plateau ladder (issue #914): the PRP page's Accept / Not now / End.
  server.registerTool(
    "apply_prp_plateau_step",
    {
      title: "Apply PRP plateau step",
      description:
        "Act on the plateau ladder for one stalled focused lift, as the PRP page's plateau row does. When a lift stalls (dpr_status stall.stalled), PRP suggests one rung at a time (dpr_status plateau.suggestion): range (a different rep range, e.g. 8-10 to 4-6), variant (a close variant done in the lift's place: same movement pattern and main muscle, never a disliked lift or one an open injury keeps out, its first weight seeded from the lift's e1RM), tempo (a paused 3-2-X squat or press, main lifts only) or volume (one more working set a session). A rung runs 3 to 6 weeks (default 4), then the lift goes back to how it was and its first sessions back ask for a calibration set. action accept starts PRP's suggestion, or the rung you pass (variant optionally names the exercise); not_now puts the suggestion off for two weeks, and the next one is the rung after it; end stops the running rung today. Fatigue across lifts is handled by deload weeks, not by this. Returns the lift's plateau state and next call as they come out. Pass dry_run: true to preview.",
      inputSchema: {
        exercise: z.string().describe("The focused lift's exercise id or name"),
        action: z.enum(["accept", "not_now", "end"]),
        rung: z
          .enum(["range", "variant", "tempo", "volume"])
          .optional()
          .describe("Accept (or put off) this rung instead of PRP's suggestion"),
        variant: z
          .string()
          .optional()
          .describe('With rung "variant": the exercise id or name to do instead'),
        weeks: z.number().int().min(3).max(6).optional().describe("How long the rung runs"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => applyPrpPlateauStep(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_prp_tier",
    {
      title: "Set PRP lift tier",
      description:
        "Override one lift's PRP tier, as the PRP page's Advanced tier picker does. PRP infers main (barbell squat, bench, deadlift, overhead press and close variants), secondary (other compounds) or accessory (isolation) from the lift's equipment, mechanic and name; this overrides it for that lift. tier: auto clears the override. dpr_status shows each lift's tier, inferred tier and override. Pass dry_run: true to preview.",
      inputSchema: {
        exercise: z.string().describe("Exercise id or name"),
        tier: z
          .enum([...LIFT_TIERS, "auto"])
          .describe("main, secondary, accessory, or auto to clear"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => setPrpTier(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_weight_step",
    {
      title: "Set machine weight step",
      description:
        "Correct the weights a cable stack or machine comes in, as the exercise card's Weights sheet does. PRP learns each machine's step and lightest weight from the weights logged on it, one gym at a time, so its suggestions land on real pins; dpr_status shows what it uses (nextCall.weightStep and its source). step is the gap between pins in the user's units, lightest the first pin (worked out from the heaviest logged weight when left out). step: auto clears the correction. Pass dry_run: true to preview.",
      inputSchema: {
        exercise: z.string().describe("Exercise id or name; cable and machine lifts only"),
        gym: z
          .string()
          .optional()
          .describe('Gym id or name, "" for no gym; omit for where the lift was last done'),
        step: z
          .union([z.number().positive().max(200), z.literal("auto")])
          .describe("Gap between pins, or auto to clear the correction"),
        lightest: z.number().min(0).max(2000).optional().describe("The machine's lightest weight"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => setWeightStep(context, { ...input, dryRun: dry_run })),
  );

  // PRP phases (issue #917, the block part of #437): start, end, renew, mesocycle mode.
  server.registerTool(
    "start_prp_phase",
    {
      title: "Start PRP phase",
      description:
        "Start PR Progression on a set of lifts, as the PRP page's setup does, and turn PRP on. By default it starts a rolling phase: no planned end, a deload week (same weights, about 40% fewer sets) every 4 to 6 trained weeks or sooner on fatigue, and each lift's goal shown in dpr_status as a forecast e1RM at the next deload week, from PRP's e1RM estimate. weeks: 6, 8 or 12 starts a fixed block with a set goal instead (Advanced in the app). lifts names the exercises in order; with none, or with add_program_lifts, every weighted lift in the active program with a recorded weight is added. experience (novice, intermediate, advanced) defaults to the user's PRP level, else one inferred from training age; preset (conservative, moderate, aggressive) to their PRP preset. volume_mode also grows each muscle's weekly sets (mesocycle mode). Fails while a block is running: end_prp_phase or renew_prp_phase first. Pass dry_run: true to preview.",
      inputSchema: {
        lifts: z.array(z.string()).optional().describe("Exercise ids or names, in order"),
        add_program_lifts: z
          .boolean()
          .optional()
          .describe("Also add every active-program lift with a recorded weight"),
        experience: z.enum(dprExperienceEnum.enumValues).optional(),
        preset: z.enum(dprAggressivenessEnum.enumValues).optional(),
        weeks: z
          .union([z.literal(6), z.literal(8), z.literal(12)])
          .optional()
          .describe("A fixed block's length; leave out for a rolling phase"),
        volume_mode: z.boolean().optional().describe("Mesocycle mode: grow weekly sets too"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, add_program_lifts, volume_mode, ...input }) =>
      startPrpPhase(context, {
        ...input,
        addProgramLifts: add_program_lifts,
        volumeMode: volume_mode,
        dryRun: dry_run,
      }),
    ),
  );

  server.registerTool(
    "end_prp_phase",
    {
      title: "End PRP phase",
      description:
        "End the running PRP phase or block, as the PRP page's End phase and recap do. deload_week: true starts a deload week first (same weights, about 40% fewer sets, 7 days), after which call again to finish it; without it the block finishes now, which also skips the rest of a deload week. Returns the recap: each lift's baseline and final e1RM, change, best set, and for a fixed block its goal and whether it was hit (a rolling phase's forecasts aren't goals to hit). PRP has no running block afterwards until start_prp_phase; renew_prp_phase ends and restarts in one go. dry_run defaults to true: show the user the recap, then call again with dry_run: false.",
      inputSchema: {
        deload_week: z
          .boolean()
          .optional()
          .describe("A deload week first instead of finishing now"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, deload_week }) =>
      endPrpPhase(context, { deloadWeek: deload_week, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "renew_prp_phase",
    {
      title: "Renew PRP phase",
      description:
        "End the running PRP phase or block and start a new rolling phase on the same lifts at once, each lift's baseline being its final e1RM, as the recap's Start next phase does with the lifts carried over. Keeps the program and mesocycle mode; experience and preset default to the old block's. Returns the ended block's recap and the new phase as dpr_status shows it. dry_run defaults to true: show the user the preview, then call again with dry_run: false.",
      inputSchema: {
        experience: z.enum(dprExperienceEnum.enumValues).optional(),
        preset: z.enum(dprAggressivenessEnum.enumValues).optional(),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => renewPrpPhase(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_prp_volume_mode",
    {
      title: "Set PRP mesocycle mode",
      description:
        "Switch mesocycle mode on the running PRP phase or block, as the PRP page's Volume plan switch does: on top of load, PRP grows each muscle's weekly working sets (2 more a week while sessions go well, held on a high RPE, dropped after a miss), and deload weeks cut them back. Pass dry_run: true to preview.",
      inputSchema: {
        on: z.boolean(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => setPrpVolumeMode(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "volume_report",
    {
      title: "Volume report",
      description:
        "Training volume grouped by muscle, exercise, or week, over a date range. Counts working sets only (warm-up sets excluded). By muscle, each week also has working sets per muscle (a secondary muscle counts half a set) and whether each muscle is under, within or over the weekly set range for `goal` (strength 5–10 sets, hypertrophy 10–20; default hypertrophy).",
      inputSchema: {
        groupBy: z.enum(["muscle", "exercise", "week"]),
        from: z.string().datetime({ offset: true }),
        to: z.string().datetime({ offset: true }),
        goal: z.enum(["strength", "hypertrophy"]).optional(),
        detail: DETAIL_PARAM,
      },
    },
    handle((input) => volumeReport(context, input)),
  );

  server.registerTool(
    "weekly_summary",
    {
      title: "Weekly summary",
      description:
        "Read-only. What was done in a training week (weeks start on the user's chosen week-start day): workouts, working sets and total volume (weight × reps), working sets and volume per muscle checked against the weekly set range for `goal` (strength 5–10, hypertrophy 10–20; default hypertrophy; a secondary muscle counts half a set), and sets and volume per exercise. Working sets only: warm-up sets and warm-up exercises are left out. Defaults to the current week; pass `weeks` to also get the weeks before it, newest first.",
      inputSchema: {
        date: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("Any date/time inside the week to summarize (default: now)"),
        weeks: z
          .number()
          .int()
          .min(1)
          .max(MAX_SUMMARY_WEEKS)
          .optional()
          .describe("How many weeks to return, ending with the week of `date` (default 1)"),
        goal: z.enum(["strength", "hypertrophy"]).optional(),
        detail: DETAIL_PARAM,
      },
    },
    handle((input) => weeklySummary(context, input)),
  );

  // Training-insight report tools (#860): local days, formulas stated.
  const insightDay = (what: string) =>
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
      .describe(`YYYY-MM-DD, the user's local calendar day; ${what}`);
  const insightRange = {
    from: insightDay("first day of the range"),
    to: insightDay(`last day of the range, inclusive (at most ${INSIGHT_RANGE_MAX_DAYS} days)`),
  };
  const insightExercise = z
    .string()
    .optional()
    .describe("Only this exercise, by name or id; an unknown name fails with close matches");

  server.registerTool(
    "get_sets",
    {
      title: "Get sets",
      description: `Read-only. Every logged set in a range of the user's local days as one flat table, oldest first: local date and time (in the user's stored time zone) plus UTC time, exercise, set type (warmup, working, drop, failure) and toFailure, weight, reps, RPE (null when not logged, never 0), rest before the set (seconds since the workout's previous set; null for the first), routine and gym, and prpSuggestion (what PRP suggested for that lift's section when its rows were prefilled, or null). Deleted workouts and edited-away set versions are left out. Paged: up to ${GET_SETS_DEFAULT_LIMIT} rows by default; pass nextCursor back as cursor until it is null. Use this for per-set charts; use volume_report for muscle volume and repeated_target_trends for RPE at the same weight and reps.`,
      inputSchema: {
        ...insightRange,
        exercise: insightExercise,
        routine: z
          .string()
          .optional()
          .describe("Only workouts of this routine, by id or exact name"),
        gym: z.string().optional().describe("Only workouts at this gym, by id or name"),
        setType: z.enum(setKindEnum.enumValues).optional(),
        limit: z.number().int().positive().max(GET_SETS_MAX_LIMIT).optional(),
        cursor: z.string().optional().describe("nextCursor from the previous page"),
      },
    },
    handle((input) => getSets(context, input)),
  );

  server.registerTool(
    "repeated_target_trends",
    {
      title: "Repeated target trends",
      description:
        "Read-only. Per exercise, weight and reps (a target; bodyweight lifts at weight 0), one entry per session in a range of local days: set count, each set's RPE and their average (with how many sets it's from), and the session's best e1RM both plain and RPE-adjusted, plus days and sick days since the target's previous session. Each target has its first and last RPE and the change; sorted with the biggest drop in RPE (got easier) first. Answers \"which lifts got easier at the same weight?\" in one call. Warm-ups left out unless includeWarmups. The e1RM formulas are in the result's `formulas`.",
      inputSchema: {
        ...insightRange,
        exercise: insightExercise,
        minSessions: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Only targets repeated in at least this many sessions (default 2)"),
        includeWarmups: z.boolean().optional(),
      },
    },
    handle((input) => repeatedTargetTrendsTool(context, input)),
  );

  server.registerTool(
    "progress_decomposition",
    {
      title: "Progress decomposition",
      description:
        "Read-only. Per exercise over a range of local days, splits the change in the best e1RM from the first to the last session into a weight part (more load), a reps part (more reps) and an effort part (lower RPE at the same work), which add up to the change, and names the one that dominates. Uses the RPE-adjusted e1RM when both ends have an RPE, else the plain e1RM with no effort part (`basis`). Exercises with fewer than two sessions with weight and reps come back as insufficient_data. Formulas are in `formulas`.",
      inputSchema: { ...insightRange, exercise: insightExercise },
    },
    handle((input) => progressDecompositionTool(context, input)),
  );

  server.registerTool(
    "training_context",
    {
      title: "Training context",
      description: `Read-only and private to the user. One timeline over a range of local days of what can explain a dip: sick days, injuries open in the range (area, side, opened and healed days, pain levels logged), gym changes between workouts, and gaps between workouts longer than gapDays (default ${DEFAULT_GAP_DAYS}) as layoffs. Also returns each workout's local day and gym.`,
      inputSchema: {
        ...insightRange,
        gapDays: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe(`A gap longer than this many days is a layoff (default ${DEFAULT_GAP_DAYS})`),
      },
    },
    handle((input) => trainingContext(context, input)),
  );

  server.registerTool(
    "data_quality_flags",
    {
      title: "Data quality flags",
      description: `Read-only. Sets and exercises in a range of local days to treat with caution, each with a type, a plain explanation and the workout or exercise it points to: rapid_sets (two sets in one workout logged under rapidSetSeconds apart, default ${DEFAULT_RAPID_SET_SECONDS}, so their RPE is a guess), missing_primary_muscle (a strength exercise volume totals leave out), no_muscle_tags (info: tagged only with muscle groups, so it shows as "other" in muscle-level volume), and stale_predicted_1rm (a lift trained in the last six months but not in the staleWeeks, default ${DEFAULT_STALE_WEEKS}, before the range's end, so its predicted 1RM is old). Flags only; fix the data in the app or with the write tools.`,
      inputSchema: {
        ...insightRange,
        rapidSetSeconds: z.number().positive().max(600).optional(),
        staleWeeks: z.number().int().min(1).max(26).optional(),
      },
    },
    handle((input) => dataQualityFlags(context, input)),
  );

  server.registerTool(
    "search_exercises",
    {
      title: "Search exercises",
      description:
        "Search the exercise catalog by name/alias or machine make/model, muscle, and/or equipment. A muscle is a group or any muscle or head id from list_muscles, and matches exercises tagged with it or anything beneath it. Results include muscle tree tags (primaryTargets, secondaryTargets), machine make/model, pulley type, gym and the user's preference (like or dislike) when set.",
      inputSchema: {
        query: z.string().optional(),
        muscles: z.array(z.string()).optional(),
        equipment: z.string().optional(),
      },
    },
    handle((input) => searchExercisesTool(context, input)),
  );

  server.registerTool(
    "list_muscles",
    {
      title: "List muscles",
      description:
        "Read-only. The muscle tree: each muscle group, the anatomical muscles in it, and the heads of a muscle where training can bias one part over another (e.g. shoulders > deltoid > rear delt). Exercises are tagged with these ids at any depth (primaryTargets, secondaryTargets); their group muscles are derived from those tags.",
      inputSchema: {},
    },
    handle(async () => listMuscles()),
  );

  server.registerTool(
    "create_routine",
    {
      title: "Create routine",
      description: `Build a new strength routine with an ordered list of exercises and targets. For a warm-up, use create_warmup instead; for a workout the user wants just once, use create_one_off_workout.${PREFERENCE_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        name: z.string(),
        folder: z.string().optional(),
        notes: z.string().optional(),
        warmup: z
          .string()
          .optional()
          .describe("A warm-up routine (id or name) that runs before this routine"),
        warmupMinutes: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Warm-up timer length for this routine; defaults to the warm-up's own"),
        exercises: z.array(routineExerciseSchema),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => createRoutine(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "create_one_off_workout",
    {
      title: "Create one-off workout",
      description: `Build a temporary workout for one session, like create_routine but kept out of the user's routine list and Plan. Use it for an AI-made workout the user asked for once ("give me a workout for today", "something easy for Saturday"); use create_routine when they want something to keep. It ends on its own when a workout from it is finished, or at its lifetime: "24h" (24 hours from now: for "now", "today" or "tonight"), a date YYYY-MM-DD (that calendar day in the user's timezone: for a named day like "Saturday"; it shows on the phone only that day), or "until_done" (no deadline: for "next time I'm at the gym"). Tell the user which lifetime you picked. A new "24h" or "until_done" one-off replaces an older unstarted one of those kinds. It can't be scheduled or put in a program; discard it with delete_routine, or keep it with save_one_off_as_routine.${PREFERENCE_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        name: z.string(),
        notes: z.string().optional(),
        lifetime: z
          .union([
            z.enum(["24h", "until_done"]),
            z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
          ])
          .describe('"24h", "until_done", or a calendar day YYYY-MM-DD'),
        warmup: z
          .string()
          .optional()
          .describe("A warm-up routine (id or name) that runs before this workout"),
        warmupMinutes: z.number().int().positive().optional(),
        exercises: z.array(routineExerciseSchema),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, lifetime, ...input }) =>
      createRoutine(context, {
        ...input,
        oneOff: lifetime === "24h" || lifetime === "until_done" ? lifetime : { day: lifetime },
        dryRun: dry_run,
      }),
    ),
  );

  server.registerTool(
    "list_one_off_workouts",
    {
      title: "List one-off workouts",
      description:
        "Read-only. The user's one-off workouts that haven't ended (not finished, discarded or past their lifetime): id, name, lifetime (24h, day or until_done), expiresAt or day, status (upcoming, live or in_progress) and exercise count. Use the id with get_routine, update_routine, delete_routine or save_one_off_as_routine.",
      inputSchema: {},
    },
    handle(() => listOneOffWorkouts(context)),
  );

  server.registerTool(
    "save_one_off_as_routine",
    {
      title: "Save one-off as routine",
      description: `Keep a one-off workout as a normal routine, like the phone's "Save as routine": it joins the routine list and no longer expires.${PREVIEW_HINT}`,
      inputSchema: {
        routine: z.string().describe("One-off workout id, or its exact name"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => saveOneOffAsRoutine(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "update_routine",
    {
      title: "Update routine",
      description: `Amend a routine or warm-up: its name/folder/notes, its linked warm-up and warm-up timer, and/or replace its entire exercise list (the result counts how many existing exercises were replaced).${PREFERENCE_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        routineId: z.string().describe("Routine id, or its exact name"),
        name: z.string().optional(),
        folder: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        warmup: z
          .string()
          .nullable()
          .optional()
          .describe(
            "Warm-up routine (id or name) to run before this one; null unlinks it. Strength routines only.",
          ),
        warmupMinutes: z
          .number()
          .int()
          .positive()
          .nullable()
          .optional()
          .describe("Warm-up timer length in minutes; null clears it"),
        exercises: z.array(routineExerciseSchema).optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => updateRoutine(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_tempo",
    {
      title: "Set tempo",
      description: `Set lifting tempos for a whole routine or a whole program at once, as the phone's Tempo sheet does (issue #850): \`tempo\` puts the same tempo on every lift in scope, \`exercises\` sets single lifts (applied after \`tempo\`). Tempo is seconds lowering-pause-lifting, e.g. "3-1-1", with an optional fourth number for seconds between reps, e.g. "3-1-1-2"; the lift can be X (explosive), e.g. "2-0-X"; 0–20 each; null or "" clears. Warm-up routines and warm-up or cardio exercises take no tempo. \`apply_suggested\` first gives every lift with no tempo its PRP tier's (issue #916): isolation 3-1-1, machine compounds, rows and pulldowns 2-0-1, main lifts none; never a deadlift, Olympic lift or single; a tempo already set stays. Returns every lift's resulting tempo by routine. Changing a lift's tempo starts a fresh PRP comparison for it, seeded from its previous e1RM; a lift with no tempo history keeps its PRP history. The user sees tempos only with Settings → Advanced → Tempo on.${PREVIEW_HINT}`,
      inputSchema: {
        routine: z.string().optional().describe("Routine id or exact name. Pass this or program."),
        program: z
          .string()
          .optional()
          .describe("Program id or exact name: every routine in it. Pass this or routine."),
        tempo: z.string().nullable().optional().describe("The same tempo on every lift in scope"),
        exercises: z
          .array(
            z.object({
              exercise: z.string().describe("Exercise name or id"),
              tempo: z.string().nullable(),
              routine: z
                .string()
                .optional()
                .describe("In a program, only this routine's (id or name) lift"),
            }),
          )
          .optional(),
        apply_suggested: z
          .boolean()
          .optional()
          .describe(
            "Give every lift with no tempo its tier's suggested one, as the Tempo sheet's Apply suggested tempos",
          ),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, apply_suggested, ...input }) =>
      setTempo(context, { ...input, applySuggested: apply_suggested, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "schedule_workout",
    {
      title: "Schedule workout",
      description: `Plan a future session from a routine. "date" is YYYY-MM-DD (that calendar day, stored as 12:00 UTC so it shows on the right day for timezones UTC-11 to UTC+11) or an ISO date-time with offset for a specific time.${PREVIEW_HINT}`,
      inputSchema: {
        routineId: z.string().describe("Routine id, or its exact name"),
        date: scheduleDateSchema,
        notes: z.string().optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => scheduleWorkout(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "log_past_workout",
    {
      title: "Log past workout",
      description: `Record a workout that has already finished (e.g. one done without the phone), with its exercises and sets. The session is created already finished, so it shows up in History after the phone's next sync and counts toward PRs, volume and PRP like any other workout. It can never start, change or end a workout that is in progress on the phone. PRs are detected against every set logged before this workout.${PREVIEW_HINT}`,
      inputSchema: {
        startedAt: z.string().datetime({ offset: true }).describe("When the workout started"),
        durationMinutes: z
          .number()
          .positive()
          .max(24 * 60)
          .optional()
          .describe(
            `How long it lasted (default ${DEFAULT_DURATION_MINUTES}). Must end in the past.`,
          ),
        name: z.string().optional().describe("Defaults to the routine's name, if one is given"),
        routineId: z
          .string()
          .optional()
          .describe("The routine this workout followed, if any (id or exact name)"),
        notes: z.string().optional(),
        bodyweight: z.number().positive().optional(),
        gym: z
          .string()
          .optional()
          .describe("The gym it was at, by name or id from list_gyms; none when omitted"),
        exercises: z
          .array(
            z.object({
              exercise: z.string().describe("Exercise name or id"),
              notes: z.string().optional(),
              sets: z
                .array(
                  z.object({
                    weight: z.number().nonnegative().optional().describe("In the user's units"),
                    reps: z.number().int().nonnegative().optional(),
                    rpe: z.number().min(RPE_MIN).max(RPE_MAX).optional(),
                    rir: z.number().int().nonnegative().optional(),
                    durationSeconds: z.number().int().positive().optional(),
                    distance: z.number().nonnegative().optional(),
                    kind: z.enum(setKindEnum.enumValues).optional(),
                    calibration: z.boolean().optional().describe(CALIBRATION_HINT),
                  }),
                )
                .min(1),
            }),
          )
          .min(1),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => logPastWorkout(context, { ...input, dryRun: dry_run })),
  );

  const editSetValues = {
    weight: z.number().nonnegative().nullable().optional().describe("In the user's units"),
    reps: z.number().int().nonnegative().nullable().optional(),
    rpe: z.number().min(RPE_MIN).max(RPE_MAX).nullable().optional(),
    rir: z.number().int().nonnegative().nullable().optional(),
    durationSeconds: z.number().int().positive().nullable().optional(),
    distance: z.number().nonnegative().nullable().optional(),
    kind: z.enum(setKindEnum.enumValues).optional(),
    calibration: z.boolean().optional().describe(CALIBRATION_HINT),
  };
  server.registerTool(
    "edit_workout",
    {
      title: "Edit workout",
      description:
        "Change a finished workout, as the phone's Edit workout does: name, notes, date and start (every set moves with it), length, gym, routine, effort, bodyweight, the day's pain, sets (values, kind, add, delete) and exercises (add, replace, rest, tempo, superset, note, reorder, remove). Ids come from get_workout. Edited sets are new rows, never changed in place, and each touched lift's PRs are re-checked from the earliest change on, so the preview lists PRs gained and lost. A workout already on Strava gets its new name and description there (Strava can't move its time). A workout in progress is refused. dry_run defaults to true: show the user the preview, then call again with dry_run: false.",
      inputSchema: {
        sessionId: z.string().describe("Workout id from list_workouts"),
        name: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        startedAt: z.string().datetime({ offset: true }).optional().describe("New start"),
        durationMinutes: z
          .number()
          .positive()
          .max(24 * 60)
          .optional(),
        gym: z.string().nullable().optional().describe("Gym name or id; null clears it"),
        routineId: z
          .string()
          .nullable()
          .optional()
          .describe("Routine id or exact name; null clears it"),
        intensity: z.enum(["light", "maintain", "push"]).nullable().optional(),
        bodyweight: z.number().positive().nullable().optional(),
        pain: z
          .array(
            z.object({
              injury: z.string().describe("Injury id from list_injuries"),
              level: z.number().int().min(0).max(10),
            }),
          )
          .optional()
          .describe("The workout day's pain check-ins"),
        sets: z
          .object({
            update: z.array(z.object({ setId: z.string(), ...editSetValues })).optional(),
            delete: z.array(z.string()).optional().describe("Set ids"),
            add: z.array(z.object({ sessionExerciseId: z.string(), ...editSetValues })).optional(),
          })
          .optional(),
        exercises: z
          .object({
            add: z
              .array(
                z.object({
                  exercise: z.string().describe("Exercise name or id"),
                  notes: z.string().optional(),
                  sets: z.array(z.object(editSetValues)).min(1),
                }),
              )
              .optional(),
            replace: z
              .array(z.object({ sessionExerciseId: z.string(), exercise: z.string() }))
              .optional(),
            update: z
              .array(
                z.object({
                  sessionExerciseId: z.string(),
                  notes: z.string().nullable().optional(),
                  restSeconds: z.number().int().positive().nullable().optional(),
                  tempo: z.string().nullable().optional(),
                  supersetGroup: z.number().int().nonnegative().nullable().optional(),
                }),
              )
              .optional(),
            remove: z.array(z.string()).optional().describe("sessionExerciseIds"),
            order: z.array(z.string()).optional().describe("sessionExerciseIds in their new order"),
          })
          .optional(),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => editWorkout(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "upsert_exercise",
    {
      title: "Upsert exercise",
      description: `Create a custom exercise, or edit one (editing a global catalog exercise clones it into your own copy, ADR-008). A strength exercise needs at least one primary muscle; list helpers as secondary muscles (each counts half a set), not primary. For finer tags, give primaryTargets/secondaryTargets (ids from list_muscles, at any depth) instead of primaryMuscles/secondaryMuscles: the groups are derived from them. Editing only the group muscles clears the finer tags.${PREVIEW_HINT}`,
      inputSchema: {
        id: z.string().optional().describe("Omit to create a new exercise"),
        name: z.string().optional(),
        aliases: z.array(z.string()).optional(),
        primaryMuscles: z.array(z.enum(muscleEnum.enumValues)).optional(),
        secondaryMuscles: z.array(z.enum(muscleEnum.enumValues)).optional(),
        primaryTargets: z
          .array(z.enum(muscleTargetEnum.enumValues))
          .optional()
          .describe("Muscle tree ids (list_muscles) this exercise mainly trains"),
        secondaryTargets: z
          .array(z.enum(muscleTargetEnum.enumValues))
          .optional()
          .describe("Muscle tree ids it helps with (each counts half a set)"),
        equipment: z.string().optional(),
        mechanic: z.enum(mechanicEnum.enumValues).optional(),
        force: z.enum(forceEnum.enumValues).optional(),
        level: z.enum(levelEnum.enumValues).optional(),
        trackingType: z.enum(trackingTypeEnum.enumValues).optional(),
        instructions: z.array(z.string()).optional(),
        isArchived: z.boolean().optional(),
        machineBrand: z
          .string()
          .optional()
          .describe("Machine make, e.g. Hammer Strength. Empty clears"),
        machineModel: z.string().optional().describe("Machine model. Empty clears"),
        pulleyType: z
          .enum(["single", "double", "none"])
          .optional()
          .describe("Cable machine pulley setup; none = not a cable machine"),
        gym: z
          .string()
          .optional()
          .describe("Gym id or exact name (see list_gyms) the machine is at. Empty clears"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => upsertExercise(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "merge_exercises",
    {
      title: "Merge exercises",
      description:
        "Repoints every historical reference from mergeId to keepId and archives mergeId, without orphaning any set. Hard to undo, so dry_run defaults to true: the first call only reports how many session exercises, routine exercises and PRs would be repointed. Show that to the user and call again with dry_run: false to actually merge.",
      inputSchema: { keepId: z.string(), mergeId: z.string(), dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) => mergeExercises(context, { ...input, dryRun: dry_run })),
  );

  // Exercise preference (issue #795): Like / None / Dislike from the exercise sheet.
  server.registerTool(
    "list_exercise_preferences",
    {
      title: "List exercise preferences",
      description:
        "Read-only. The exercises the user liked and disliked. Smart workouts and the program generator favour liked ones and never pick disliked ones; do the same when building routines or programs. Exercises not listed have no preference.",
      inputSchema: {},
    },
    handle(() => listExercisePreferences(context)),
  );
  server.registerTool(
    "set_exercise_preference",
    {
      title: "Set exercise preference",
      description: `Set the user's preference for an exercise, like the exercise sheet's Like / None / Dislike: "like" favours it, "dislike" stops Jim from picking it (the user can still add it), "none" clears it.${PREVIEW_HINT}`,
      inputSchema: {
        exercise: z.string().describe("Exercise id or name"),
        preference: z.enum(["like", "dislike", "none"]),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) =>
      setExercisePreferenceTool(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "delete_routine",
    {
      title: "Delete routine",
      description: `Delete a routine or warm-up, as the phone's Delete button does. Past workouts built from it are unaffected. Hard to undo from the phone, so dry_run defaults to true: confirm with the user, then call again with dry_run: false.`,
      inputSchema: {
        routine: z.string().describe("Routine id, or its exact name"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteRoutine(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "list_warmup_templates",
    {
      title: "List warm-up templates",
      description:
        "Read-only. The built-in warm-up templates the phone offers (full body, legs, upper body, full-body stretch): key, name, timer minutes and exercises. Pass a key to create_warmup to add one.",
      inputSchema: {},
    },
    handle(() => listWarmupTemplates(context)),
  );

  server.registerTool(
    "create_warmup",
    {
      title: "Create warm-up",
      description: `Create a warm-up: a routine of kind "warmup" whose exercises run as the timed warm-up block before any routine it's linked to, and never count toward working volume or PRs. Either add a built-in template by key (see list_warmup_templates) or give a custom exercise list, each with sets and reps or seconds. attachTo links it to strength routines straight away (or use update_routine's warmup later). A template leaves out exercises the user disliked.${PREFERENCE_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        template: z.string().optional().describe("Built-in template key, e.g. full-body"),
        name: z.string().optional().describe("Required for a custom warm-up"),
        notes: z.string().optional(),
        minutes: z.number().int().positive().optional().describe("Warm-up timer length"),
        folder: z.string().optional(),
        exercises: z
          .array(
            z.object({
              exercise: z.string().describe("Exercise name or id"),
              sets: z.number().int().positive().optional().describe("Default 1"),
              reps: z.number().int().positive().optional(),
              seconds: z
                .number()
                .int()
                .positive()
                .optional()
                .describe("Hold or work time per set; give this or reps"),
              notes: z.string().optional(),
            }),
          )
          .optional(),
        attachTo: z
          .array(z.string())
          .optional()
          .describe("Strength routines (ids or names) that should run this warm-up first"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => createWarmup(context, { ...input, dryRun: dry_run })),
  );

  const programEntrySchema = z.object({
    routine: z
      .string()
      .nullable()
      .optional()
      .describe("Routine id or name; omit or null for a rest day"),
    weekday: z
      .number()
      .int()
      .min(0)
      .max(6)
      .optional()
      .describe("0 = Sunday .. 6 = Saturday; required in weekly mode"),
  });

  server.registerTool(
    "list_programs",
    {
      title: "List programs",
      description:
        "Read-only. Every program: a rotating sequence (next = the one after the last completed) or a weekly schedule (each routine pinned to a weekday). Shows which one is active, its entries in order (rest days included), and week N of M for one with a planned length.",
      inputSchema: {},
    },
    handle(() => listPrograms(context)),
  );

  server.registerTool(
    "create_program",
    {
      title: "Create program",
      description: `Create a program from existing routines, as a rotating sequence or a weekly schedule. activate: true makes it the one active program, which the phone's Workout tab suggests from.${PREVIEW_HINT}`,
      inputSchema: {
        name: z.string(),
        mode: z.enum(programModeEnum.enumValues).optional().describe("Default sequence"),
        notes: z.string().optional(),
        durationWeeks: z.number().int().positive().optional().describe("Planned length"),
        entries: z.array(programEntrySchema),
        activate: z.boolean().optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => createProgram(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "update_program",
    {
      title: "Update program",
      description: `Rename a program, change its mode, notes or planned length, replace its entries, or make it active (active: true; any other active program is switched off) or inactive.${PREVIEW_HINT}`,
      inputSchema: {
        program: z.string().describe("Program id, or its exact name"),
        name: z.string().optional(),
        mode: z.enum(programModeEnum.enumValues).optional(),
        notes: z.string().nullable().optional(),
        durationWeeks: z.number().int().positive().nullable().optional(),
        entries: z.array(programEntrySchema).optional().describe("Replaces every entry"),
        active: z.boolean().optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => updateProgram(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "delete_program",
    {
      title: "Delete program",
      description:
        "Delete a program. Its routines and past workouts are unaffected. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        program: z.string().describe("Program id, or its exact name"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteProgram(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "list_scheduled_workouts",
    {
      title: "List scheduled workouts",
      description:
        "Read-only. Workouts planned with schedule_workout, soonest first. Upcoming only unless includePast.",
      inputSchema: { includePast: z.boolean().optional() },
    },
    handle((input) => listScheduledWorkouts(context, input)),
  );

  server.registerTool(
    "cancel_scheduled_workout",
    {
      title: "Cancel scheduled workout",
      description:
        "Remove a planned workout (id from list_scheduled_workouts). dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: { id: z.string(), dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) =>
      cancelScheduledWorkout(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "delete_workout",
    {
      title: "Delete workout",
      description:
        "Delete a finished workout from history, as the phone's Delete workout does: it drops out of History, PRs, volume and PRP. A workout still in progress is refused. Can't be undone on the phone, so dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        sessionId: z.string().describe("Workout id from list_workouts"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteWorkout(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "log_body_measurement",
    {
      title: "Log body measurement",
      description: `Log a weigh-in, body fat % or a circumference. One entry per kind per day, like the phone: logging the same kind again that day updates it. A weigh-in that becomes the latest also updates the profile's current bodyweight.${PREVIEW_HINT}`,
      inputSchema: {
        kind: z.enum(MEASUREMENT_KINDS),
        value: z.number().positive(),
        unit: z
          .enum(["lb", "kg", "in", "cm", "pct"])
          .optional()
          .describe("Default: what the phone shows this kind in for the user's units"),
        measuredAt: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe("Default now. Include the user's UTC offset so it lands on the right day"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => logBodyMeasurement(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "delete_body_measurement",
    {
      title: "Delete body measurement",
      description:
        "Delete one measurement entry (its id from get_body_measurements). dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: { id: z.string(), dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) =>
      deleteBodyMeasurement(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "list_gyms",
    {
      title: "List gyms",
      description:
        "Read-only. The gyms the user trains at, home gym first, with each one's address, notes and, when the address is matched to a real place, its coordinates (onMap).",
      inputSchema: {},
    },
    handle(() => listGyms(context)),
  );

  server.registerTool(
    "search_places",
    {
      title: "Search places",
      description:
        "Read-only. Look up real places (OpenStreetMap) matching a gym's name or address, the way the app's address field does. Pass the chosen place's label as address with its latitude and longitude to create_gym or update_gym to put the gym on the Analysis map.",
      inputSchema: {
        query: z.string().describe("A gym name and/or address, at least 3 characters"),
      },
    },
    handle((input) => findPlaces(input)),
  );

  server.registerTool(
    "create_gym",
    {
      title: "Create gym",
      description: `Add a gym the user trains at. The first gym becomes the home gym; pass makeHome to make a later one home.${PREVIEW_HINT}`,
      inputSchema: {
        name: z.string(),
        address: z.string().optional(),
        latitude: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe(
            "From search_places; pins the address on the map. Needs longitude and an address",
          ),
        longitude: z.number().min(-180).max(180).optional().describe("From search_places"),
        notes: z.string().optional(),
        makeHome: z.boolean().optional().describe("Make this the home gym"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => createGym(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "update_gym",
    {
      title: "Update gym",
      description: `Rename a gym, change its address or notes, pin its address to a real place, or make it the home gym. Omitted fields stay as they are; an empty string clears address or notes. A new address without latitude/longitude unpins the gym from the map.${PREVIEW_HINT}`,
      inputSchema: {
        gym: z.string().describe("Gym id, or its exact name"),
        name: z.string().optional(),
        address: z.string().optional(),
        latitude: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe(
            "From search_places; pins the address on the map. Needs longitude and an address",
          ),
        longitude: z.number().min(-180).max(180).optional().describe("From search_places"),

        notes: z.string().optional(),
        makeHome: z.boolean().optional().describe("true makes this the home gym"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => updateGym(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "delete_gym",
    {
      title: "Delete gym",
      description:
        "Delete a gym. If it was the home gym, the next gym becomes home. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        gym: z.string().describe("Gym id, or its exact name"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteGym(context, { ...input, dryRun: dry_run })),
  );

  // Gym cards (issue #878, ADR-026): listed and deleted, never read. The code
  // is a door credential, so no tool returns or sets it.
  server.registerTool(
    "list_gym_cards",
    {
      title: "List gym cards",
      description:
        "Read-only. The membership cards and key tags the user keeps in the app to show at the gym door: each card's name, barcode format, color and gym. The card's code is private and never returned; cards are added by scanning them in the app.",
      inputSchema: {},
    },
    handle(() => listGymCards(context)),
  );
  server.registerTool(
    "delete_gym_card",
    {
      title: "Delete gym card",
      description:
        "Delete a gym card from the app. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        card: z.string().describe("Card id, or its exact name (see list_gym_cards)"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteGymCard(context, { ...input, dryRun: dry_run })),
  );

  // Injuries (issue #627): private to the user, like everything here.
  const injuryRef = z
    .string()
    .describe('Injury id from list_injuries, or an open injury\'s label such as "left knee"');
  const painLevel = z
    .number()
    .int()
    .min(PAIN_MIN)
    .max(PAIN_MAX)
    .describe("Pain level: 0 is no pain, 10 the worst possible");

  server.registerTool(
    "list_injuries",
    {
      title: "List injuries",
      description:
        "Read-only. The user's open injuries with today's pain, what the app suggests for exercises that work the area (light at pain 1–3, swap at 4–6, skip at 7+), whether to ask if it's healed, and the daily pain log. Days without a check-in have no pain level. Pass includeHealed for past injuries too. Exercises whose primary or secondary muscles include the area are affected; knee means quadriceps, hamstrings and calves, elbow biceps, triceps and forearms, wrist forearms, hip glutes, adductors and abductors, ankle calves. While an injury hits a lift's primary muscle, PRP treats it as a light day, then eases it back in on its first session after healing, unless the user's injuriesAffectPrp setting is false (tracking only). Each injury's exerciseRules (set_injury_exercise_rule) override that for specific exercises.",
      inputSchema: {
        includeHealed: z.boolean().optional().describe("Also list healed injuries"),
      },
    },
    handle((input) => listInjuries(context, input)),
  );

  server.registerTool(
    "report_injury",
    {
      title: "Report injury",
      description: `Report an injury like the app does: where it hurts, the side for paired areas, when it started and today's pain, plus an optional note. A flare-up in an area that healed is a new injury.${PREVIEW_HINT}`,
      inputSchema: {
        area: z
          .string()
          .describe(
            "A muscle (e.g. chest, lower back, hamstrings) or a joint: knee, elbow, wrist, hip, ankle",
          ),
        side: z
          .enum(["left", "right", "both"])
          .optional()
          .describe(
            "Required for paired areas; ignored for abdominals, lower back, middle back and neck",
          ),
        startedOn: z.string().optional().describe("YYYY-MM-DD; defaults to today"),
        painLevel,
        note: z.string().optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => reportInjury(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "log_pain",
    {
      title: "Log pain",
      description: `Log a day's pain check-in for an open injury. Logging the same day again replaces that day's level.${PREVIEW_HINT}`,
      inputSchema: {
        injury: injuryRef,
        painLevel,
        day: z.string().optional().describe("YYYY-MM-DD; defaults to today"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => logPain(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "heal_injury",
    {
      title: "Mark injury healed",
      description: `Mark an injury healed, closing it. Only do this when the user says it has healed; list_injuries' askHealed means it's worth asking.${PREVIEW_HINT}`,
      inputSchema: {
        injury: injuryRef,
        day: z.string().optional().describe("YYYY-MM-DD it healed; defaults to today"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => healInjury(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_injury_exercise_rule",
    {
      title: "Set injury exercise rule",
      description: `Say how an open injury treats one exercise, instead of the area-wide treatment (pain-band suggestion, and PRP's light day on a primary hit). Applies while the injury is open, even to an exercise that doesn't work the area's muscles (e.g. bench bothering a wrist). effect: fine = this exercise doesn't bother it (no hint, PRP as normal); limit = train it within maxWeight and/or a rep range (PRP holds the weight at the cap and aims inside the range; a session under the rule still doesn't count toward progression); light = go light (PRP light day), optionally within a cap or range; avoid = skip or swap it (PRP light day if done anyway, and Replace leaves it out). note is shown on the exercise during workouts, e.g. "pause at the bottom". Setting a rule for an exercise that already has one replaces it. Use when the user describes what a specific exercise does to an injury.${PREVIEW_HINT}`,
      inputSchema: {
        injury: injuryRef,
        exercise: z.string().describe("Exercise name or id"),
        effect: z.enum(INJURY_RULE_EFFECTS),
        maxWeight: z
          .number()
          .positive()
          .optional()
          .describe("Heaviest weight to use, in the user's units; limit and light only"),
        repsLow: z
          .number()
          .int()
          .min(1)
          .max(INJURY_RULE_REPS_MAX)
          .optional()
          .describe("Bottom of the rep range"),
        repsHigh: z
          .number()
          .int()
          .min(1)
          .max(INJURY_RULE_REPS_MAX)
          .optional()
          .describe("Top of the rep range"),
        note: z.string().max(INJURY_RULE_NOTE_MAX).optional().describe("Shown on the exercise"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) =>
      setInjuryExerciseRule(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "clear_injury_exercise_rule",
    {
      title: "Clear injury exercise rule",
      description:
        "Remove an injury's rule for one exercise, so the area-wide treatment applies to it again. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        injury: injuryRef,
        exercise: z.string().describe("Exercise name or id"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) =>
      clearInjuryExerciseRule(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "delete_injury",
    {
      title: "Delete injury",
      description:
        "Delete an injury and its pain check-ins, e.g. one reported by mistake. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: { injury: injuryRef, dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) => deleteInjury(context, { ...input, dryRun: dry_run })),
  );

  // Sick days (issue #779): private to the user, like injuries.
  const sickDay = (what: string) => z.string().describe(`YYYY-MM-DD; ${what}`);
  server.registerTool(
    "list_sick_days",
    {
      title: "List sick days",
      description:
        "Read-only. The days the user marked as sick, newest first, with any note, and whether today is one. A sick day never changes a workout: it lowers its week's streak target by one (a week sick enough to need no workout neither counts nor breaks the streak) and pushes a running PRP block's end back a day. Narrow with from/to.",
      inputSchema: {
        from: sickDay("earliest day to list").optional(),
        to: sickDay("latest day to list").optional(),
      },
    },
    handle((input) => listSickDays(context, input)),
  );
  server.registerTool(
    "mark_sick_day",
    {
      title: "Mark sick day",
      description: `Mark a day, or a run of days up to a month long, as sick days, like the app's "Take a sick day". Days already marked stay marked (a note given replaces theirs). Days can't be in the future.${PREVIEW_HINT}`,
      inputSchema: {
        from: sickDay("first sick day; defaults to today").optional(),
        to: sickDay("last sick day; defaults to from").optional(),
        note: z.string().max(SICK_DAY_NOTE_MAX).optional().describe('e.g. "flu"'),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => markSickDays(context, { ...input, dryRun: dry_run })),
  );
  server.registerTool(
    "unmark_sick_day",
    {
      title: "Unmark sick day",
      description:
        "Unmark a day, or a run of days, the user marked as sick by mistake. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        from: sickDay("first day to unmark"),
        to: sickDay("last day to unmark; defaults to from").optional(),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => unmarkSickDays(context, { ...input, dryRun: dry_run })),
  );

  // Strava sync (issue #836): connected in the app, since it needs Strava's own sign-in page.
  server.registerTool(
    "get_strava_status",
    {
      title: "Get Strava status",
      description:
        "Read-only. Whether the account is connected to Strava, as which athlete, and whether finished workouts post by themselves. Pass a workout id to see whether that workout is on Strava (status not_posted, queued, posting, posted or failed, with the activity link once posted).",
      inputSchema: {
        workoutId: z.string().uuid().optional().describe("A workout id from list_workouts"),
      },
    },
    handle((input) => getStravaStatus(context, input)),
  );
  server.registerTool(
    "post_workout_to_strava",
    {
      title: "Post workout to Strava",
      description:
        "Post one finished workout to Strava, like the History screen's Post to Strava: a Weight Training activity (or the matching cardio sport) with its exercises, working sets and PRs; warm-ups are left out. Needs Strava connected in the app, and a workout posts once. Strava's API can't delete an activity, so dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        workoutId: z.string().uuid().describe("A finished workout's id from list_workouts"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => postWorkoutToStrava(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "set_strava_auto_post",
    {
      title: "Set Strava auto-post",
      description: `Turn Settings' "Auto-post to Strava" on or off: whether each finished workout posts to Strava by itself. Needs Strava connected in the app. A workout can still be posted by hand with post_workout_to_strava.${PREVIEW_HINT}`,
      inputSchema: { autoPost: z.boolean(), dry_run: dryRunParam(false) },
    },
    handle(({ dry_run, ...input }) => setStravaAutoPost(context, { ...input, dryRun: dry_run })),
  );

  // Garmin (issue #966): connected, disconnected and shared with Claude in the
  // app only. Every read of its data needs that sharing switch.
  const GARMIN_CONSENT =
    'Needs "Share Garmin data with Claude" turned on in the app (Settings → Connections → Garmin Connect); you can\'t turn it on. Name the `source` (e.g. "Garmin CIRQA") when you show this data.';
  server.registerTool(
    "get_garmin_status",
    {
      title: "Get Garmin status",
      description:
        "Read-only. Whether the account is connected to Garmin Connect, which device, when data last came in, which kinds of data are switched on, and whether the user shares Garmin data with Claude.",
      inputSchema: {},
    },
    handle(() => getGarminStatus(context)),
  );
  server.registerTool(
    "get_readiness",
    {
      title: "Get readiness",
      description: `Read-only. Jim's readiness for today, from Garmin: low, normal or high against the user's own last 28 days (learning until there are 14 nights), with sleep (seconds), HRV (ms), resting heart rate and Body Battery next to what's usual, plus each day behind it. This is Jim's own reading, not Garmin's Training Readiness. ${GARMIN_CONSENT}`,
      inputSchema: {},
    },
    handle(() => getReadiness(context)),
  );
  server.registerTool(
    "list_garmin_activities",
    {
      title: "List Garmin activities",
      description: `Read-only. Runs, rides, swims, strength sessions and other activities Garmin recorded, newest first, with time, distance, heart rate, calories and the Jim workout each belongs to (workoutId, null when it stands alone). ${GARMIN_CONSENT}`,
      inputSchema: {
        from: z.string().datetime({ offset: true }).optional().describe("Started at or after"),
        to: z.string().datetime({ offset: true }).optional().describe("Started before"),
        limit: z.number().int().min(1).max(200).optional().describe("Defaults to 50"),
      },
    },
    handle((input) => getGarminActivities(context, input)),
  );
  server.registerTool(
    "get_workout_heart_rate",
    {
      title: "Get workout heart rate",
      description: `Read-only. A finished workout's average and max heart rate and calories from Garmin, and the average and max during each lift. heartRate is null when no Garmin activity matches; list_garmin_activities and set_garmin_activity_workout can tie one to it. ${GARMIN_CONSENT}`,
      inputSchema: { workoutId: z.string().uuid().describe("A workout id from list_workouts") },
    },
    handle((input) => getWorkoutHeartRate(context, input)),
  );
  server.registerTool(
    "update_garmin_settings",
    {
      title: "Update Garmin settings",
      description: `Choose what Jim takes from Garmin: workout heart rate, readiness, bodyweight, and which cardio types land in History (the full list, not a change to it). Only applies to data that arrives from now on. shareWithClaude can only be turned off here.${PREVIEW_HINT}`,
      inputSchema: {
        workoutHeartRate: z.boolean().optional(),
        readiness: z.boolean().optional(),
        bodyweight: z.boolean().optional(),
        cardioTypes: z.array(z.enum(GARMIN_CARDIO_KINDS)).optional(),
        shareWithClaude: z.literal(false).optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => updateGarminSettings(context, { ...input, dryRun: dry_run })),
  );
  server.registerTool(
    "set_garmin_activity_workout",
    {
      title: "Set Garmin activity workout",
      description: `Put a Garmin activity's heart rate on a workout, like History's "Add heart rate", or take it off (workoutId null). The workout's previous activity comes off. ${GARMIN_CONSENT}${PREVIEW_HINT}`,
      inputSchema: {
        activityId: z.string().uuid().describe("An activity id from list_garmin_activities"),
        workoutId: z.string().uuid().nullable().describe("A workout id, or null to take it off"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) =>
      setGarminActivityWorkoutTool(context, { ...input, dryRun: dry_run }),
    ),
  );
  server.registerTool(
    "remove_garmin_activity",
    {
      title: "Remove Garmin activity",
      description: `Remove a Garmin activity from Jim for good; it stays in Garmin Connect and won't come back on a later sync. ${GARMIN_CONSENT} dry_run defaults to true: confirm with the user, then call again with dry_run: false.`,
      inputSchema: {
        activityId: z.string().uuid().describe("An activity id from list_garmin_activities"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) =>
      removeGarminActivityTool(context, { ...input, dryRun: dry_run }),
    ),
  );

  // Friends' activity and comments (issues #746, #749): the Home feed and
  // comments sheet. Comments are seen by the owner and their friends.
  const commentTarget = {
    workoutId: z
      .string()
      .optional()
      .describe("A workout's id from list_friend_activity (or the user's own from list_workouts)"),
    postId: z
      .string()
      .optional()
      .describe("A record or achievement post's id from list_friend_activity"),
  };

  server.registerTool(
    "list_friend_activity",
    {
      title: "List friend activity",
      description:
        "Read-only. Accepted friends' latest finished workouts and posts (records, achievements, shared workouts), newest first, with reactions and comment counts, as the app's Home feed shows them. Friends who turned sharing off are left out. A workout post's comments are on its workoutId.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().describe("How many of each; default 20"),
      },
    },
    handle((input) => listFriendActivity(context, input)),
  );

  server.registerTool(
    "list_comments",
    {
      title: "List comments",
      description:
        "Read-only. The comments on a workout or post (the user's own or a friend's), oldest first, with who wrote each, whether the user may delete it, and its reactions. Pass exactly one of workoutId or postId.",
      inputSchema: commentTarget,
    },
    handle((input) => listComments(context, input)),
  );

  server.registerTool(
    "add_comment",
    {
      title: "Add comment",
      description: `Comment on a friend's (or the user's own) finished workout or post, as the user. Friends see it under the post. Up to ${COMMENT_MAX_LENGTH} characters; @username mentions a friend. Pass exactly one of workoutId or postId.${PREVIEW_HINT}`,
      inputSchema: {
        ...commentTarget,
        text: z.string().describe("The comment"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => addComment(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "react_to_comment",
    {
      title: "React to comment",
      description: `React to a comment as the user, as the app's comments sheet does. One reaction per person: a different kind replaces theirs, the same kind takes it back (the result says whether it's now there).${PREVIEW_HINT}`,
      inputSchema: {
        commentId: z.string().describe("A comment id from list_comments"),
        kind: z
          .enum(REACTION_KINDS)
          .describe(REACTION_KINDS.map((kind) => `${kind} ${REACTION_EMOJI[kind]}`).join(", ")),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => reactToComment(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "react_to_workout",
    {
      title: "React to workout or post",
      description: `React to a friend's finished workout or record/achievement post as the user, as the Home feed action row does. One reaction per person: a different kind replaces theirs, the same kind takes it back. Pass exactly one of workoutId or postId.${PREVIEW_HINT}`,
      inputSchema: {
        ...commentTarget,
        kind: z
          .enum(REACTION_KINDS)
          .describe(REACTION_KINDS.map((kind) => `${kind} ${REACTION_EMOJI[kind]}`).join(", ")),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => reactToWorkout(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "delete_comment",
    {
      title: "Delete comment",
      description:
        "Delete one of the user's own comments, or any comment on the user's own workout or post. dry_run defaults to true: confirm with the user, then call again with dry_run: false.",
      inputSchema: {
        commentId: z.string().describe("A comment id from list_comments"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => deleteComment(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "get_settings",
    {
      title: "Get settings",
      description:
        "Read-only. The user's settings: units, bar weight, plates, default rest, default set count, idle-workout auto-end, week start, appearance, Advanced feature switches, profile (sex, birthdate, height, bodyweight) and PR Progression (PRP, stored as dpr*) options.",
      inputSchema: {},
    },
    handle(() => getSettings(context)),
  );

  server.registerTool(
    "update_settings",
    {
      title: "Update settings",
      description: `Change any of the settings get_settings returns; only the fields given change. Changing units only changes how weights are shown and entered. The phone picks changes up the next time the app is opened fresh.${PREVIEW_HINT}`,
      inputSchema: {
        units: z.enum(unitsEnum.enumValues).optional(),
        defaultBarWeight: z.number().positive().optional(),
        availablePlates: z.array(z.number().positive()).min(1).optional(),
        defaultRestSeconds: z.number().int().nonnegative().optional(),
        defaultSetCount: z
          .number()
          .int()
          .min(SET_COUNT_MIN)
          .max(SET_COUNT_MAX)
          .optional()
          .describe("Sets planned during a workout for a lift with no target and no history"),
        weekStart: z.number().int().min(0).max(6).optional().describe("0 = Sunday .. 6 = Saturday"),
        weeklyWorkoutGoal: z
          .number()
          .int()
          .min(1)
          .max(7)
          .optional()
          .describe("Workouts per week Home's week rings count toward"),
        colorScheme: z.enum(colorSchemeEnum.enumValues).optional(),
        accentColor: z.enum(accentColorEnum.enumValues).optional(),
        fontFamily: z.enum(fontFamilyEnum.enumValues).optional(),
        cardStyle: z.enum(cardStyleEnum.enumValues).optional(),
        advancedFeatures: z
          .boolean()
          .optional()
          .describe(
            "Advanced (true) or Simple (false) mode, the master switch on Settings → Advanced: Simple hides every feature below (RPE stays while PRP is on)",
          ),
        showRpe: z
          .boolean()
          .optional()
          .describe("RPE column during a workout; always shown while PRP is on"),
        showPaceTracker: z.boolean().optional().describe("Live pace card during a workout"),
        showStrengthHints: z
          .boolean()
          .optional()
          .describe("Strength-standard weights (Beginner to Elite) under the big lifts"),
        showSetTypes: z
          .boolean()
          .optional()
          .describe("Set type menu (warm-up / working / failure); off, sets log as working"),
        showRestStats: z
          .boolean()
          .optional()
          .describe("Average rest vs target and per-set rest times in summaries and history"),
        showMuscleDetail: z
          .boolean()
          .optional()
          .describe(
            "Muscle detail: Volume by muscle opens each group into its muscles and heads (e.g. side vs rear delt), and the map shades them",
          ),
        showSetTimer: z
          .boolean()
          .optional()
          .describe(
            "Working set timer (off by default): Start set / End set during a workout times each set, shown in summaries and history",
          ),
        showTempo: z
          .boolean()
          .optional()
          .describe(
            "Tempo (off by default): the routine editor's tempo field and the tempo line during workouts and in history. Tempos set with create_routine/update_routine are kept either way",
          ),
        tempoCues: z
          .boolean()
          .optional()
          .describe(
            "Tempo cues (off by default, issue #846): Down / Pause / Up called out during a set after a 10 s get-ready countdown. Only takes effect while showSetTimer and showTempo are both on",
          ),
        tempoCueStyle: z
          .enum(tempoCueStyleEnum.enumValues)
          .optional()
          .describe("How tempo cues sound: voice (spoken words) or sounds (sound effects only)"),
        tempoCountReps: z
          .boolean()
          .optional()
          .describe(
            "Count reps (off by default, issue #867): each finished rep is counted out loud with the tempo cues, in either cue style. Only takes effect while tempoCues does",
          ),
        showPartnerMode: z
          .boolean()
          .optional()
          .describe(
            "Partner mode (off by default, issue #891): during a workout, add a training partner and log their sets beside yours with a You / partner switch. Partner sets never count toward your own history, PRs or PRP; get_workout returns them under `partner`",
          ),
        showInjuryRules: z
          .boolean()
          .optional()
          .describe(
            "Exercise rules editor on Profile → Injuries; rules already set (set_injury_exercise_rule) apply either way",
          ),
        injuriesAffectPrp: z
          .boolean()
          .optional()
          .describe(
            "Whether open injuries bend PRP (light days, EASE after healing, rule caps and rep ranges); false makes PRP ignore injuries. Holds in Simple mode too",
          ),
        showInjuryHints: z
          .boolean()
          .optional()
          .describe(
            "Go light / swap / skip suggestions and rule notes on affected exercises during a workout, and Replace sparing the injury; the injury icon and pain check-in stay either way. Both injury switches false = tracking only",
          ),
        autoEndWorkoutMinutes: z
          .number()
          .int()
          .min(MIN_AUTO_END_MINUTES)
          .max(MAX_AUTO_END_MINUTES)
          .nullable()
          .optional()
          .describe(
            "Minutes with no activity before the phone ends a workout by itself (default 60); null turns auto-end off",
          ),
        pushRestTimer: z
          .boolean()
          .optional()
          .describe("Rest timer notification when a rest ends while Jim is closed"),
        pushWorkoutReminders: z
          .boolean()
          .optional()
          .describe("Still-working-out reminder and workout-ended notification"),
        pushWhatsNew: z
          .boolean()
          .optional()
          .describe("What's new notification after a Jim update, at most once a day"),
        pushWhatsNewEveryDeploy: z
          .boolean()
          .optional()
          .describe(
            "With What's new on, send it for every new feature as soon as it's deployed instead of at most once a day",
          ),
        pushNightBefore: z
          .boolean()
          .optional()
          .describe(
            "Tomorrow's workout: a reminder the evening before each training day of the active weekly program (default off). The phone schedules it the next time Jim opens",
          ),
        nightBeforeTime: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .nullable()
          .optional()
          .describe(
            'When the night-before reminder fires, as 24-hour local "HH:MM"; null is Smart (about 2 hours after the user usually lifts, between 19:00 and 21:30)',
          ),
        nightBeforePrp: z
          .boolean()
          .optional()
          .describe("Include the lead PRP target in the night-before reminder"),
        sex: z.enum(sexEnum.enumValues).nullable().optional(),
        birthdate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional()
          .describe("YYYY-MM-DD"),
        heightCm: z.number().positive().nullable().optional(),
        bodyweight: z.number().positive().nullable().optional().describe("In the user's units"),
        dprEnabled: z.boolean().optional().describe("Turns PR Progression (PRP) on or off"),
        dprAggressiveness: z.enum(dprAggressivenessEnum.enumValues).optional(),
        dprExperience: z.enum(dprExperienceEnum.enumValues).nullable().optional(),
        dprDefaultRepLow: z.number().int().min(1).max(100).optional(),
        dprDefaultRepHigh: z.number().int().min(1).max(100).optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => updateSettings(context, { ...input, dryRun: dry_run })),
  );

  if (context.isAdmin) registerAdminTools(server, context);

  return server;
}

const ADMIN_HINT =
  " Admin only (the account's role is checked on every call). Runs across every account.";
const USER_PARAM = z.string().describe("The account: its id, email or username");

/**
 * The admin console's tools (issue #811), one for each thing /admin can do.
 * Listed only for an admin's session; each call checks the role again.
 */
function registerAdminTools(server: McpServer, context: UserContext) {
  server.registerTool(
    "admin_overview",
    {
      title: "Admin: overview",
      description: `Usage across Jim: accounts that opened the app and that trained (DAU/WAU/MAU and over the range, with the previous range to compare), signups, workouts finished, a daily series of each, and the app version spread.${ADMIN_HINT}`,
      inputSchema: { range: z.enum(["7d", "30d", "90d"]).optional().describe("Default 30d") },
    },
    handle((input) => adminOverview(context, input)),
  );

  server.registerTool(
    "admin_failures",
    {
      title: "Admin: failures",
      description: `Client errors, sync failures, server errors and MCP tool errors grouped by fingerprint, with events, accounts affected, version, first and last seen. Pass a fingerprint for one group's affected accounts, versions and latest occurrences with stacks.${ADMIN_HINT}`,
      inputSchema: {
        range: z.enum(["24h", "7d", "30d"]).optional().describe("Default 7d"),
        source: z.enum(["client", "sync", "server", "mcp"]).optional(),
        fingerprint: z.string().max(100).optional(),
      },
    },
    handle((input) => adminFailures(context, input)),
  );

  server.registerTool(
    "admin_performance",
    {
      title: "Admin: performance",
      description: `p50 and p75 of each Web Vital (LCP, INP, CLS, TTFB, FCP) and the cold start to a usable Lift screen, by app version and overall, with sample counts. Milliseconds, except CLS.${ADMIN_HINT}`,
      inputSchema: { range: z.enum(["24h", "7d", "30d"]).optional().describe("Default 7d") },
    },
    handle((input) => adminPerformance(context, input)),
  );

  server.registerTool(
    "admin_feedback",
    {
      title: "Admin: feedback",
      description: `In-app feedback filed as GitHub issues, newest first, with the submitting account where it can be matched. Read only.${ADMIN_HINT}`,
      inputSchema: {
        state: z.enum(["open", "closed", "all"]).optional().describe("Default open"),
        type: z.enum(["bug", "enhancement", "question"]).optional(),
      },
    },
    handle((input) => adminFeedback(context, input)),
  );

  server.registerTool(
    "admin_health",
    {
      title: "Admin: health",
      description: `Database size and connections, sync lag (p50/p95 over 24 h), the slowest queries, and whether the MCP server, web app, Postgres and the GitHub feedback token answer.${ADMIN_HINT}`,
      inputSchema: {},
    },
    handle(() => adminHealth(context)),
  );

  server.registerTool(
    "admin_list_users",
    {
      title: "Admin: list users",
      description: `Accounts with role, joined, last active and workouts finished, searchable by email, username or name.${ADMIN_HINT}`,
      inputSchema: {
        query: z.string().optional(),
        sort: z.enum(["active", "joined"]).optional().describe("Default active"),
        limit: z.number().int().positive().max(200).optional(),
      },
    },
    handle((input) => adminListUsers(context, input)),
  );

  server.registerTool(
    "admin_get_user",
    {
      title: "Admin: get user",
      description: `One account's facts (role, joined, last active, workouts, sign-in state, last update/reset requests), profile and every setting. No workout content.${ADMIN_HINT}`,
      inputSchema: { user: USER_PARAM },
    },
    handle((input) => adminGetUser(context, input)),
  );

  server.registerTool(
    "admin_lifting_report",
    {
      title: "Admin: lifting report",
      description: `One account's lifting report over a range of their local days (default the last 90): workouts, per week, working sets, volume and training time; workouts per week against their weekly goal; sets per week by muscle group; top lifts with e1RM at the start and end of the range; PRs; recent workouts. Weights in the account's units; RPE only when their settings show it. pdfUrl downloads the same report as a PDF from /admin. Each call is written to the audit log.${ADMIN_HINT}`,
      inputSchema: {
        user: USER_PARAM,
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("YYYY-MM-DD, inclusive"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("YYYY-MM-DD, inclusive; at most 366 days after from"),
      },
    },
    handle((input) => adminLiftingReport(context, input)),
  );

  server.registerTool(
    "admin_audit_log",
    {
      title: "Admin: audit log",
      description: `Every admin write, newest first: who, to whom, what changed and whether from the web or MCP.${ADMIN_HINT}`,
      inputSchema: { limit: z.number().int().positive().max(500).optional() },
    },
    handle((input) => adminAuditLog(context, input)),
  );

  server.registerTool(
    "admin_update_user_settings",
    {
      title: "Admin: update a user's settings",
      description: `Changes another account's settings, with the same fields and rules as the user's own (the shape get_settings returns, e.g. units, weeklyWorkoutGoal, advancedFeatures, dprEnabled). Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        user: USER_PARAM,
        settings: z.record(z.string(), z.unknown()).describe("The fields to change"),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) =>
      adminUpdateUserSettings(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "admin_update_user_profile",
    {
      title: "Admin: update a user's profile",
      description: `Changes another account's username, display name, bio or sharing. The picture stays theirs. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        user: USER_PARAM,
        username: z.string().optional(),
        displayName: z.string().nullable().optional(),
        bio: z.string().nullable().optional(),
        shareWorkouts: z.boolean().optional(),
        shareWorkoutDetails: z.boolean().optional(),
        discoverableByFriendsOfFriends: z.boolean().optional(),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, user, ...profile }) =>
      adminUpdateUserProfile(context, {
        user,
        profile: Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== undefined)),
        dryRun: dry_run,
      }),
    ),
  );

  server.registerTool(
    "admin_set_role",
    {
      title: "Admin: set a user's role",
      description: `Sets an account to User or Coach. Admin is granted and removed by script only. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        user: USER_PARAM,
        role: z.enum(["user", "coach"]),
        dry_run: dryRunParam(false),
      },
    },
    handle(({ dry_run, ...input }) => adminSetUserRole(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "admin_set_sign_in",
    {
      title: "Admin: disable or enable sign-in",
      description: `Disables an account's sign-in (ends its sessions, keeps its data) or enables it again. Not for admins or yourself. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        user: USER_PARAM,
        disabled: z.boolean(),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => adminSetUserSignIn(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "admin_send_password_reset",
    {
      title: "Admin: send a password reset",
      description: `Emails an account the same password reset link Forgot password sends. A dry run only names the address. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: { user: USER_PARAM, dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) =>
      adminSendPasswordReset(context, { ...input, dryRun: dry_run }),
    ),
  );

  server.registerTool(
    "admin_request_app_update",
    {
      title: "Admin: update app",
      description: `Asks one account's phones (or every account's, with no user) to update the app: each reloads the next time it's in the background after its next sync. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: {
        user: USER_PARAM.optional().describe("The account; leave out for everyone"),
        dry_run: dryRunParam(true),
      },
    },
    handle(({ dry_run, ...input }) => adminRequestUpdate(context, { ...input, dryRun: dry_run })),
  );

  server.registerTool(
    "admin_request_local_reset",
    {
      title: "Admin: reset local data",
      description: `Asks one account's phones to wipe their local data and pull it fresh from the server, each once its unsynced changes have reached the server. Audited.${ADMIN_HINT}${PREVIEW_HINT}`,
      inputSchema: { user: USER_PARAM, dry_run: dryRunParam(true) },
    },
    handle(({ dry_run, ...input }) => adminRequestReset(context, { ...input, dryRun: dry_run })),
  );
}
