import {
  ACCOUNT_ROLES,
  type DprSuggestion,
  type InjuryExerciseRule,
  MUSCLES,
  MUSCLE_TARGETS,
  POST_KINDS,
  PULLEY_TYPES,
  type ProgressionRule,
  REACTION_KINDS,
  ROUTINE_ICON_COLORS,
  ROUTINE_ICON_SHAPES,
  SHARE_KINDS,
} from "@jim/core";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  type PgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgPolicy,
  pgSequence,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authUid, authUsers, authenticatedRole } from "drizzle-orm/supabase";

// ---------------------------------------------------------------------------
// Sync sequence — one shared, strictly increasing cursor across every
// syncable table, so GET /api/sync/pull?since=<server_seq> can take a single
// scalar cursor rather than a per-table one (see docs/ARCHITECTURE.md §3).
// ---------------------------------------------------------------------------

export const syncSeq = pgSequence("sync_seq");
const nextSyncSeq = sql`nextval('sync_seq')`;

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const unitsEnum = pgEnum("units", ["lb", "kg"]);
/** body_measurements.unit (issue #249): weights, lengths, and percent for body fat. */
export const measurementUnitEnum = pgEnum("measurement_unit", ["lb", "kg", "in", "cm", "pct"]);

export const colorSchemeEnum = pgEnum("color_scheme", ["system", "light", "dark"]);

// An account's role (issue #806). "coach" has no powers yet; "admin" opens
// /admin and the admin MCP tools. Mirrors @jim/core's ACCOUNT_ROLES.
export const accountRoleEnum = pgEnum("account_role", [...ACCOUNT_ROLES]);

export const accentColorEnum = pgEnum("accent_color", [
  "zinc",
  "blue",
  "green",
  "purple",
  "orange",
  "rose",
  "pink",
]);

export const fontFamilyEnum = pgEnum("font_family", ["sans", "serif", "mono"]);

// How the routine cards (Up next, the pre-workout sheet) are drawn: "plain" is the
// original flat card, "glass" a frosted card over blurred routine-colored gradients.
export const cardStyleEnum = pgEnum("card_style", ["plain", "glass"]);
// How tempo cues sound (issue #846): spoken words or sound effects.
export const tempoCueStyleEnum = pgEnum("tempo_cue_style", ["voice", "sounds"]);

// Biological sex, used to select the correct strength-standards table (see
// packages/core's strength-standards module) — not a broader identity field.
export const sexEnum = pgEnum("sex", ["male", "female"]);

// The controlled vocabulary this seed data ships with (see ADR-008). Sourced
// from free-exercise-db, which already uses a small, consistent muscle list.
// Lives in @jim/core (see its exercises/muscles.ts) so client-side UI can
// import the same list without pulling this package's Postgres client code
// into a browser bundle.
export const muscleEnum = pgEnum("muscle", [...MUSCLES]);

// Every node of the muscle tree (issue #874): groups, muscles and heads.
// Exercises are tagged with these; their group tags above are derived from
// them (core's groupTagsFromTargets).
export const muscleTargetEnum = pgEnum("muscle_target", MUSCLE_TARGETS as [string, ...string[]]);

export const mechanicEnum = pgEnum("mechanic", ["compound", "isolation"]);
export const forceEnum = pgEnum("force", ["push", "pull", "static"]);
export const levelEnum = pgEnum("level", ["beginner", "intermediate", "expert"]);

export const trackingTypeEnum = pgEnum("tracking_type", [
  "weight_reps",
  "time",
  "distance",
  "bodyweight",
  "weighted_bodyweight",
  // Cardio (issue #423): a distance covered in a time, e.g. a 5 km run in 25:00.
  "distance_time",
]);

// Warm-ups/stretches (issue #59) are exercises like any other, but live in
// their own category: they're logged for reps or time, tracked for how often
// they're done rather than for PRs/volume, and grouped at the start of a
// workout. Cardio (issue #423) is logged for time and/or distance, sits in
// the workout alongside strength, and stays out of volume and the body map.
export const exerciseCategoryEnum = pgEnum("exercise_category", ["strength", "warmup", "cardio"]);

// Issue #450: a cable machine's pulley setup; null = not a cable machine / unknown.
export const pulleyTypeEnum = pgEnum("pulley_type", [...PULLEY_TYPES]);

// A "warmup" routine is a reusable warm-up block (e.g. "Leg warm-up") that a
// strength routine can link to as its warm-up (routines.warmup_routine_id).
export const routineKindEnum = pgEnum("routine_kind", ["strength", "warmup"]);

// Small shape+color icon shown per routine (issue #150), so a list of
// routines doesn't read as identical rows. Kept as two small enums rather
// than one combined one so each axis can grow (a new shape or color)
// without an enum-value migration touching every existing routine's value.
export const routineIconShapeEnum = pgEnum("routine_icon_shape", [...ROUTINE_ICON_SHAPES]);
export const routineIconColorEnum = pgEnum("routine_icon_color", [...ROUTINE_ICON_COLORS]);

// "drop" is kept for sets logged before issue #161 removed it as a UI
// option (Postgres enums can't drop a value without recreating the type) —
// apps/web/lib/sessions/set-kinds.ts's SET_KINDS is the selectable subset.
export const setKindEnum = pgEnum("set_kind", ["warmup", "working", "drop", "failure"]);

export const prKindEnum = pgEnum("pr_kind", ["1rm", "volume", "weight", "reps_at_weight"]);

export const programModeEnum = pgEnum("program_mode", ["sequence", "weekly"]);

// Dynamic Progression (DPR, issue #207). Mirrors @jim/core's DprPresetName,
// ExperienceLevel, and the block lifecycle.
export const dprAggressivenessEnum = pgEnum("dpr_aggressiveness", [
  "conservative",
  "moderate",
  "aggressive",
]);
export const dprExperienceEnum = pgEnum("dpr_experience", ["novice", "intermediate", "advanced"]);
// A program's PRP goal (issue #907). Mirrors @jim/core's DprGoal.
export const dprGoalEnum = pgEnum("dpr_goal", ["strength", "size", "both"]);
export const dprBlockStatusEnum = pgEnum("dpr_block_status", ["active", "deload", "completed"]);
// A DPR user's "how hard today?" pick for one session (issue #235). Mirrors
// @jim/core's SessionIntensity.
export const sessionIntensityEnum = pgEnum("session_intensity", ["light", "maintain", "push"]);
// A friend request (issue #35) is "pending" until the addressee accepts it;
// declining or unfriending deletes the row rather than keeping a status.
export const friendshipStatusEnum = pgEnum("friendship_status", ["pending", "accepted"]);

// What a friend can react to a finished workout with (issue #303); the UI
// shows each as an emoji (@jim/core's REACTION_EMOJI).
export const reactionKindEnum = pgEnum("reaction_kind", [...REACTION_KINDS]);

// What a post shares with friends (issue #316): a finished workout, a
// personal record or an earned achievement. Mirrors @jim/core's POST_KINDS.
export const postKindEnum = pgEnum("post_kind", [...POST_KINDS]);

// What a share link freezes (issue #254). Mirrors @jim/core's SHARE_KINDS.
export const shareKindEnum = pgEnum("share_kind", [...SHARE_KINDS]);

// ---------------------------------------------------------------------------
// users — mirrors auth.users; row is created for a user on first sign-in
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    // How friends find each other (issue #35): lowercase, unique, matched
    // exactly. Filled from the email's local part by the users_default_username
    // trigger (migration 0023) when a row is created without one.
    username: text("username"),
    // The profile picture friends see (issue #316): a small square JPEG data
    // URL the phone crops and shrinks before upload (@jim/core's
    // AVATAR_MAX_LENGTH caps it). Null shows the username's initial.
    avatar: text("avatar"),
    // Profile header (issues #751/#752): optional name and bio line friends see.
    displayName: text("display_name"),
    bio: text("bio"),
    // Sharing settings (issue #316). Whether friends see this user's finished
    // workouts in their feed at all, and if so whether they see the exercises
    // and weights or just the name and duration. Posts are shared explicitly,
    // so they show either way. Read by friend_workouts() (migration 0031).
    shareWorkouts: boolean("share_workouts").notNull().default(true),
    shareWorkoutDetails: boolean("share_workout_details").notNull().default(true),
    // Friend leaderboards (issue #837). Being on friends' per-lift boards needs
    // this and share_workouts. Relative strength (best e1RM over bodyweight) is
    // opt-in on its own; the bodyweight itself is never shared. Read by
    // friend_lift_leaderboard() (migration 0080).
    shareLeaderboards: boolean("share_leaderboards").notNull().default(true),
    shareRelativeStrength: boolean("share_relative_strength").notNull().default(false),
    // When the user last opened the Home activity list (#753). Null means every
    // item counts as unread until they open it once.
    lastSeenActivityAt: timestamp("last_seen_activity_at", { withTimezone: true }),
    // Whether friends-of-friends can appear in People you may know (#754).
    discoverableByFriendsOfFriends: boolean("discoverable_by_friends_of_friends")
      .notNull()
      .default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // The account's role (issue #806). A signed-in user can never change it:
    // migration 0075's users_guard_role trigger rejects any insert or update
    // of it made as the `authenticated` role. Admin is granted by script only.
    role: accountRoleEnum("role").notNull().default("user"),
    // Force refresh (issue #808): when an admin last asked this account's
    // phones to update the app, or to wipe and re-pull their local data.
    // Delivered on the next sync pull; each device remembers the last one it
    // acted on (apps/web/lib/pwa/remote-commands.ts).
    updateRequestedAt: timestamp("update_requested_at", { withTimezone: true }),
    resetRequestedAt: timestamp("reset_requested_at", { withTimezone: true }),

    // settings
    units: unitsEnum("units").notNull().default("lb"),
    defaultBarWeight: numeric("default_bar_weight", { precision: 6, scale: 2 })
      .notNull()
      .default("45"),
    availablePlates: numeric("available_plates", { precision: 6, scale: 2 })
      .array()
      .notNull()
      .default(sql`ARRAY[45, 35, 25, 10, 5, 2.5]::numeric[]`),
    defaultRestSeconds: integer("default_rest_seconds").notNull().default(90),
    // Sets planned for a lift with no target and no history (issue #992):
    // Smart workout picks and exercises added mid-workout.
    defaultSetCount: smallint("default_set_count").notNull().default(3),
    // 0 = Sunday .. 6 = Saturday
    weekStart: smallint("week_start").notNull().default(0),
    // Workouts per week the Home week rings count toward (issue #750). Editable
    // in Settings → Workout; the setup walkthrough may seed it from a program.
    weeklyWorkoutGoal: smallint("weekly_workout_goal").notNull().default(3),
    // The phone's IANA time zone, e.g. "America/Los_Angeles", reported on
    // each settings refresh so server-side week grouping (the MCP server
    // runs in UTC) matches the app's (issue #511). Null until a phone reports.
    timeZone: text("time_zone"),
    // "system" follows the OS/browser's prefers-color-scheme; "light"/"dark" override it.
    colorScheme: colorSchemeEnum("color_scheme").notNull().default("system"),
    // The app's primary/interactive accent color, independent of light/dark. "zinc" keeps
    // the original monochrome look (accent tracks the foreground/background pair).
    accentColor: accentColorEnum("accent_color").notNull().default("zinc"),
    // The app's body typeface. "sans" keeps the original system sans-serif look.
    fontFamily: fontFamilyEnum("font_family").notNull().default("sans"),
    // The routine cards' look (issue #374). "plain" keeps the original flat cards.
    cardStyle: cardStyleEnum("card_style").notNull().default("plain"),
    // Whether the live pace tracker card shows during a workout.
    showPaceTracker: boolean("show_pace_tracker").notNull().default(true),
    // Advanced features (issue #464): the RPE column and pace tracker. Off is
    // "Simple" mode for new lifters; on keeps the app as it always was.
    advancedFeatures: boolean("advanced_features").notNull().default(true),
    // Per-feature switches on Settings → Advanced (issue #640). Each only
    // takes effect while `advancedFeatures` is on; Simple mode hides them all.
    // RPE stays shown while PRP is on regardless, since PRP reads it.
    showRpe: boolean("show_rpe").notNull().default(true),
    showStrengthHints: boolean("show_strength_hints").notNull().default(true),
    showSetTypes: boolean("show_set_types").notNull().default(true),
    showRestStats: boolean("show_rest_stats").notNull().default(true),
    // Muscle detail (issue #876): Volume by muscle breaks groups into
    // muscles and heads, and the map shades the finer surfaces.
    showMuscleDetail: boolean("show_muscle_detail").notNull().default(true),
    // Working set timer (issue #634): a Start set / End set timer that times
    // each set. Unlike the switches above it's off until turned on.
    showSetTimer: boolean("show_set_timer").notNull().default(false),
    // Tempo (issue #845): a tempo per routine exercise, shown during workouts.
    // Off until turned on, like the set timer.
    showTempo: boolean("show_tempo").notNull().default(false),
    // Tempo cues (issue #846): Down / Pause / Up called out during a set. Off
    // by default, and only in effect while the set timer and tempo are on.
    tempoCues: boolean("tempo_cues").notNull().default(false),
    tempoCueStyle: tempoCueStyleEnum("tempo_cue_style").notNull().default("voice"),
    // Counts each finished rep out loud with the tempo cues (issue #867),
    // whichever cue style is picked. Off by default.
    tempoCountReps: boolean("tempo_count_reps").notNull().default(false),
    // Partner mode (issue #891): log a training partner's sets beside yours
    // during a workout. Off until turned on, like the set timer.
    showPartnerMode: boolean("show_partner_mode").notNull().default(false),
    // Exercise rules on Profile → Injuries (issue #724). Rules already set
    // still apply with it off; it only hides the editor.
    showInjuryRules: boolean("show_injury_rules").notNull().default(true),
    // Injury switches on Settings → Advanced (issue #731). Unlike the
    // switches above they hold in Simple mode too, since injuries are a core
    // feature. Both off is "tracking only": injuries are logged and checked
    // in, and change nothing else.
    // Whether open injuries bend PRP: light days, EASE after healing, rule caps.
    injuriesAffectPrp: boolean("injuries_affect_prp").notNull().default(true),
    // Whether workouts show the go light / swap / skip suggestion for an injury.
    showInjuryHints: boolean("show_injury_hints").notNull().default(true),
    // Ends a workout left open with no activity for this many minutes
    // (issue #648); null turns auto-end off. The phone ends it; the server
    // only pushes the "Workout ended" alert (workout_idle_pushes below).
    autoEndWorkoutMinutes: integer("auto_end_workout_minutes").default(60),
    // Which pushes this user gets (issue #668), once a device is subscribed
    // (push_subscriptions). Each fire route and the release push check these.
    pushRestTimer: boolean("push_rest_timer").notNull().default(true),
    pushWorkoutReminders: boolean("push_workout_reminders").notNull().default(true),
    pushWhatsNew: boolean("push_whats_new").notNull().default(true),
    // What's new on every deploy with a new note instead of at most once a
    // day (issue #702). Off unless the user picks it.
    pushWhatsNewEveryDeploy: boolean("push_whats_new_every_deploy").notNull().default(false),
    // "Tomorrow's workout" the night before a program day (issue #1036). Off
    // unless the user picks it. `nightBeforeTime` is "HH:MM" local time, or
    // null for Smart (from when they usually lift); the phone works out each
    // reminder and hands them to the server (night_before_pushes below).
    pushNightBefore: boolean("push_night_before").notNull().default(false),
    nightBeforeTime: text("night_before_time"),
    nightBeforePrp: boolean("night_before_prp").notNull().default(true),
    // When the user finished or skipped the setup walkthrough (issue #464).
    // Null means a new user who hasn't seen it yet; existing rows were
    // backfilled so only new sign-ups get it.
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),

    // Profile fields feeding the strength-standards lookup (packages/core):
    // sex and bodyweight select the standards table, age adjusts it. All
    // nullable — the feature degrades to "no standard shown" without them,
    // rather than forcing profile completion. `bodyweight` is a single
    // current value in the user's `units`, kept in step with the latest
    // weigh-in in the `body_measurements` time series.
    sex: sexEnum("sex"),
    birthdate: date("birthdate"),
    heightCm: numeric("height_cm", { precision: 5, scale: 1 }),
    bodyweight: numeric("bodyweight", { precision: 6, scale: 2 }),

    // Dynamic Progression (issue #207) — off by default. `dprExperience` is
    // the user-confirmed level (null until the setup wizard runs);
    // `dprEquipmentIncrements` holds per-bucket overrides of @jim/core's
    // DEFAULT_INCREMENTS, e.g. { "barbell": { "lb": 5 } }.
    dprEnabled: boolean("dpr_enabled").notNull().default(false),
    dprAggressiveness: dprAggressivenessEnum("dpr_aggressiveness").notNull().default("moderate"),
    dprExperience: dprExperienceEnum("dpr_experience"),
    dprEquipmentIncrements: jsonb("dpr_equipment_increments")
      .$type<Record<string, Record<string, number>>>()
      .notNull()
      .default({}),
    dprDefaultRepLow: integer("dpr_default_rep_low").notNull().default(6),
    dprDefaultRepHigh: integer("dpr_default_rep_high").notNull().default(10),
    dprPromptDismissedAt: timestamp("dpr_prompt_dismissed_at", { withTimezone: true }),
    // Per-lift tier overrides (issue #907), exercise id → "main" | "secondary"
    // | "accessory"; a lift without one uses @jim/core's inferred `liftTier`.
    dprTierOverrides: jsonb("dpr_tier_overrides")
      .$type<Record<string, "main" | "secondary" | "accessory">>()
      .notNull()
      .default({}),
    // Corrections to the weight steps learned for a machine (issue #852):
    // exercise id → gym id (or "none") → its lightest weight and step. Read
    // it with @jim/core's `parseMachineSteps`; the learned steps are derived.
    machineSteps: jsonb("machine_steps")
      .$type<Record<string, Record<string, { start: number; step: number; units: "lb" | "kg" }>>>()
      .notNull()
      .default({}),
    // PRP's weekly rotation config (issue #910): a manual pushed-lift count
    // (null is automatic), pinned lifts and one-week skips. Read it with
    // @jim/core's `parseRotationConfig`; the rotation itself is derived.
    dprRotation: jsonb("dpr_rotation")
      .$type<{
        count?: number | null;
        pins?: string[];
        skips?: { exerciseId: string; week: string }[];
      }>()
      .notNull()
      .default({}),
    // PRP's plateau ladder (issue #914): the rungs the user accepted and the
    // "Not now"s. Read it with @jim/core's `parsePlateauConfig`; the next rung
    // and each rung's effect on the call are derived.
    dprPlateau: jsonb("dpr_plateau")
      .$type<{ steps?: unknown[]; snoozes?: unknown[] }>()
      .notNull()
      .default({}),
  },
  (table) => [
    uniqueIndex("users_username").on(table.username),
    pgPolicy("users_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.id} = ${authUid}`,
    }),
    pgPolicy("users_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.id} = ${authUid}`,
    }),
    pgPolicy("users_update_own", {
      for: "update",
      to: authenticatedRole,
      using: sql`${table.id} = ${authUid}`,
      withCheck: sql`${table.id} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// exercises — global seed rows (owner_id IS NULL) + user-owned clones (ADR-008)
// ---------------------------------------------------------------------------

export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    // Stable key for the seed script's idempotent upsert (see ADR-008); not
    // part of the app-facing model. Only meaningful while owner_id IS NULL.
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    aliases: text("aliases").array().notNull().default(sql`ARRAY[]::text[]`),
    primaryMuscles: muscleEnum("primary_muscles").array().notNull().default(sql`ARRAY[]::muscle[]`),
    secondaryMuscles: muscleEnum("secondary_muscles")
      .array()
      .notNull()
      .default(sql`ARRAY[]::muscle[]`),
    // The muscle tree tags (issue #874), at any depth. Empty means the
    // exercise is tagged at group level only, by the two columns above.
    primaryTargets: muscleTargetEnum("primary_targets")
      .array()
      .notNull()
      .default(sql`ARRAY[]::muscle_target[]`),
    secondaryTargets: muscleTargetEnum("secondary_targets")
      .array()
      .notNull()
      .default(sql`ARRAY[]::muscle_target[]`),
    equipment: text("equipment"),
    mechanic: mechanicEnum("mechanic"),
    force: forceEnum("force"),
    level: levelEnum("level"),
    trackingType: trackingTypeEnum("tracking_type").notNull(),
    category: exerciseCategoryEnum("category").notNull().default("strength"),
    instructions: text("instructions").array().notNull().default(sql`ARRAY[]::text[]`),
    imageUrls: text("image_urls").array().notNull().default(sql`ARRAY[]::text[]`),
    // A demo video link the user set (issue #252). The catalog doesn't ship
    // any; exercises without one fall back to a YouTube search (core's
    // exerciseDemo).
    videoUrl: text("video_url"),
    // Optional machine details (issue #450) and the gym the machine is at
    // (issue #451). A tombstoned gym leaves gymId pointing at it; readers
    // treat a deleted gym as none.
    machineBrand: text("machine_brand"),
    machineModel: text("machine_model"),
    pulleyType: pulleyTypeEnum("pulley_type"),
    gymId: uuid("gym_id").references((): AnyPgColumn => gyms.id, { onDelete: "set null" }),
    isArchived: boolean("is_archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Sync bookkeeping (S4): user-owned rows (custom or cloned, ADR-008) are
    // LWW like every other table. Global seed rows never round-trip through
    // push, so device_id is meaningless for them — only ever read/written
    // for owner_id IS NOT NULL rows.
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    // Global rows are reseeded by slug; a user may separately own a row with
    // the same slug (their copy-on-write clone), so the index only covers
    // owner_id IS NULL rather than being a plain unique(slug).
    uniqueIndex("exercises_global_slug")
      .on(table.slug)
      .where(sql`${table.ownerId} IS NULL`),
    index("exercises_server_seq").on(table.serverSeq),
    index("exercises_owner_seq").on(table.ownerId, table.serverSeq),
    pgPolicy("exercises_select_own_or_global", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.ownerId} IS NULL OR ${table.ownerId} = ${authUid}`,
    }),
    pgPolicy("exercises_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.ownerId} = ${authUid}`,
    }),
    pgPolicy("exercises_update_own", {
      for: "update",
      to: authenticatedRole,
      using: sql`${table.ownerId} = ${authUid}`,
      withCheck: sql`${table.ownerId} = ${authUid}`,
    }),
    pgPolicy("exercises_delete_own", {
      for: "delete",
      to: authenticatedRole,
      using: sql`${table.ownerId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// routines
// ---------------------------------------------------------------------------

export const routines = pgTable(
  "routines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    notes: text("notes"),
    position: integer("position").notNull().default(0),
    folder: text("folder"),
    kind: routineKindEnum("kind").notNull().default("strength"),
    // A strength routine's linked warm-up routine, whose exercises are
    // prepended (grouped as the warm-up) when a session starts from it.
    warmupRoutineId: uuid("warmup_routine_id").references((): AnyPgColumn => routines.id, {
      onDelete: "set null",
    }),
    // Target length of the timed warm-up block at the start of a workout.
    warmupMinutes: integer("warmup_minutes"),
    // Defaults only exist so ALTER TABLE ADD COLUMN is safe against a
    // non-empty table; every real write picks the next unused combo via
    // packages/core's pickDefaultRoutineIcon instead of taking this default.
    iconShape: routineIconShapeEnum("icon_shape").notNull().default("square"),
    iconColor: routineIconColorEnum("icon_color").notNull().default("red"),
    // A one-off (issue #798): a temporary workout, made almost always by the
    // AI through the MCP, kept out of Plan and every routine list. It ends
    // when a workout from it is finished, or at its deadline: a fixed instant
    // (`oneOffExpiresAt`, the 24-hour kind) or the end of a calendar day in
    // the phone's own timezone (`oneOffDay`). Neither set = until done.
    // Saving it as a routine clears all three. Expiry is decided on read
    // (packages/core routines/one-off.ts); nothing deletes the row.
    oneOff: boolean("one_off").notNull().default(false),
    oneOffExpiresAt: timestamp("one_off_expires_at", { withTimezone: true }),
    oneOffDay: date("one_off_day"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Sync bookkeeping (S3): last-write-wins tie-broken on (updatedAt, deviceId)
    // per ADR-003; deletedAt is a tombstone rather than a real DELETE, so a
    // deletion is itself a row pull picks up instead of silently disappearing.
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Default only exists so ALTER TABLE ADD COLUMN is safe against a
    // non-empty table; every real write always supplies its own device_id.
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("routines", table.userId),
    index("routines_server_seq").on(table.serverSeq),
    index("routines_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

export const routineExercises = pgTable(
  "routine_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    position: integer("position").notNull().default(0),
    supersetGroup: integer("superset_group"),
    targetSets: integer("target_sets"),
    targetRepsLow: integer("target_reps_low"),
    targetRepsHigh: integer("target_reps_high"),
    targetRestSeconds: integer("target_rest_seconds"),
    // Hold/duration target for time-tracked exercises (e.g. a 30s stretch).
    targetDurationSeconds: integer("target_duration_seconds"),
    // Starting weight for an exercise with no history yet. The weekly
    // auto-increment that once built on it was replaced by DPR (issue #217,
    // docs/DECISIONS.md ADR-016).
    targetWeight: numeric("target_weight", { precision: 7, scale: 2 }),
    // A custom progression rule (issue #255), @jim/core's ProgressionRule;
    // null = DPR or plain "last time" prefill. Parse with
    // `parseProgressionRule` — rows from older clients may lack it.
    progressionRule: jsonb("progression_rule").$type<ProgressionRule>(),
    // Tempo (issue #845), "3-1-1": lowering, pause at the bottom, lifting.
    // @jim/core's formatTempo form; read it with parseTempo. Null = none.
    tempo: text("tempo"),
    notes: text("notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("routine_exercises", table.userId),
    index("routine_exercises_server_seq").on(table.serverSeq),
    index("routine_exercises_user_seq").on(table.userId, table.serverSeq),
    index("routine_exercises_routine").on(table.routineId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// programs — an ordered set of routines the app suggests from: either a
// rotating sequence (next = the one after your last completed) or a weekly
// schedule (each entry pinned to a weekday). At most one is active; that's
// enforced client-side, not by a constraint, since LWW sync could otherwise
// reject a legitimate "switch active program" edit made offline.
// ---------------------------------------------------------------------------

export const programs = pgTable(
  "programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mode: programModeEnum("mode").notNull().default("sequence"),
    isActive: boolean("is_active").notNull().default(false),
    notes: text("notes"),
    position: integer("position").notNull().default(0),
    // Planned length (issue #216); null = open-ended. `activatedAt` is when
    // it last became the active program, for "Week N of M".
    durationWeeks: integer("duration_weeks"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    // What PRP trains this program for (issue #907): strength, size or both.
    dprGoal: dprGoalEnum("dpr_goal").notNull().default("both"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("programs", table.userId),
    index("programs_server_seq").on(table.serverSeq),
    index("programs_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

export const programRoutines = pgTable(
  "program_routines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    // Null marks a rest day (issue #366): a step in a sequence, or a pinned
    // weekday in a weekly schedule, with no routine to run.
    routineId: uuid("routine_id").references(() => routines.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    // 0 = Sunday .. 6 = Saturday; only meaningful when the program's mode is "weekly".
    weekday: smallint("weekday"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("program_routines", table.userId),
    index("program_routines_server_seq").on(table.serverSeq),
    index("program_routines_user_seq").on(table.userId, table.serverSeq),
    index("program_routines_program").on(table.programId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// dpr_blocks / dpr_block_lifts — Dynamic Progression training blocks (issue
// #207). Only config is stored: DPR's calls are pure @jim/core functions of
// set history, so the decision log is derived, never persisted. At most 5
// lifts per block, enforced in the app.
// ---------------------------------------------------------------------------

export const dprBlocks = pgTable(
  "dpr_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    // 6, 8 or 12; 0 for a rolling phase (issue #917)
    weeks: integer("weeks").notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: dprBlockStatusEnum("status").notNull().default("active"),
    // Snapshots from when the block started, so changing settings mid-block
    // doesn't move its goals.
    aggressiveness: dprAggressivenessEnum("aggressiveness").notNull(),
    experience: dprExperienceEnum("experience").notNull(),
    // Mesocycle mode (issue #250): DPR also grows each muscle's weekly sets
    // through the block. The plan itself is derived, never stored.
    volumeMode: boolean("volume_mode").notNull().default(false),
    // PRP v2 (issue #917): a rolling phase has no planned end. Its ends_at
    // holds ROLLING_PHASE_END (@jim/core) until the lifter ends it, and
    // weeks is 0 for one started as a phase.
    rolling: boolean("rolling").notNull().default(false),
    programId: uuid("program_id").references(() => programs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("dpr_blocks", table.userId),
    index("dpr_blocks_server_seq").on(table.serverSeq),
    index("dpr_blocks_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

export const dprBlockLifts = pgTable(
  "dpr_block_lifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockId: uuid("block_id")
      .notNull()
      .references(() => dprBlocks.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    baselineE1rm: numeric("baseline_e1rm", { precision: 7, scale: 2 }),
    goalE1rm: numeric("goal_e1rm", { precision: 7, scale: 2 }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("dpr_block_lifts", table.userId),
    index("dpr_block_lifts_server_seq").on(table.serverSeq),
    index("dpr_block_lifts_user_seq").on(table.userId, table.serverSeq),
    index("dpr_block_lifts_block").on(table.blockId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// sessions
// ---------------------------------------------------------------------------

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    routineId: uuid("routine_id").references(() => routines.id, { onDelete: "set null" }),
    name: text("name"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    notes: text("notes"),
    bodyweight: numeric("bodyweight", { precision: 6, scale: 2 }),
    // Chosen on the pre-workout sheet (issue #235); null when none was asked
    // (DPR off, or an empty workout). Adjusts this session's DPR calls only.
    intensity: sessionIntensityEnum("intensity"),
    // The gym picked on the pre-workout sheet (issue #454); null when none.
    // A tombstoned gym leaves gymId pointing at it; readers treat a deleted
    // gym as none.
    gymId: uuid("gym_id").references((): AnyPgColumn => gyms.id, { onDelete: "set null" }),
    // Whether this workout goes to Strava (issue #836): null follows the
    // Settings switch, false skips it, true posts it even with auto-post off.
    stravaPost: boolean("strava_post"),
    // Partner mode (issue #891): who is training alongside, by name; null
    // when nobody is. Their sets live in partner_sets, never in sets.
    partnerName: text("partner_name"),
    deviceId: text("device_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("sessions", table.userId),
    index("sessions_server_seq").on(table.serverSeq),
    index("sessions_user_seq").on(table.userId, table.serverSeq),
    index("sessions_user_started").on(table.userId, table.startedAt),
  ],
).enableRLS();

export const sessionExercises = pgTable(
  "session_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    position: integer("position").notNull().default(0),
    supersetGroup: integer("superset_group"),
    notes: text("notes"),
    // The exercise's sticky note (issue #271), shown in every later workout
    // with this exercise. Null means "inherit the latest earlier one"; an
    // empty string means it was cleared here.
    stickyNote: text("sticky_note"),
    // This workout's rest override from the ⋯ menu; null falls back to the
    // routine's target rest, then the user's default. 0 turns the timer off.
    restSeconds: integer("rest_seconds"),
    // Warm-up sets added from the ⋯ menu, planned ahead of the working sets.
    warmupSets: integer("warmup_sets"),
    // Working sets added past the plan with "+ Add Set" (issue #803), and
    // planned rows swiped away, by set index. Saved so a reload keeps them.
    addedSets: integer("added_sets"),
    skippedSetIndices: integer("skipped_set_indices").array(),
    // The routine exercise's tempo when this workout started (issue #845),
    // so later routine edits don't rewrite history. Null = none.
    tempo: text("tempo"),
    // What PRP suggested when this exercise's set rows were prefilled (issue
    // #906), @jim/core's DprSuggestion; read it with `parseDprSuggestion`.
    // Written once and never replaced: a log to measure PRP against, not an
    // input to it (ADR-016). Null = no PRP call, or logged before it existed.
    dprSuggestion: jsonb("dpr_suggestion").$type<DprSuggestion>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("session_exercises", table.userId),
    index("session_exercises_server_seq").on(table.serverSeq),
    index("session_exercises_user_seq").on(table.userId, table.serverSeq),
    index("session_exercises_session").on(table.sessionId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// sets — append-only; see ADR-003. UPDATE is additionally rejected by a
// trigger in the 0001 migration, independent of RLS.
// ---------------------------------------------------------------------------

export const sets = pgTable(
  "sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionExerciseId: uuid("session_exercise_id")
      .notNull()
      .references(() => sessionExercises.id, { onDelete: "cascade" }),
    setIndex: integer("set_index").notNull(),
    kind: setKindEnum("kind").notNull().default("working"),
    weight: numeric("weight", { precision: 7, scale: 2 }),
    reps: integer("reps"),
    durationSeconds: integer("duration_seconds"),
    distance: numeric("distance", { precision: 10, scale: 4 }),
    rpe: numeric("rpe", { precision: 3, scale: 1 }),
    rir: integer("rir"),
    // Rest taken before this set (issue #233): seconds since the session's
    // previous set, and the rest the timer was counting down then. Null for
    // a session's first set and for warm-up exercises, which have no rest.
    restSeconds: integer("rest_seconds"),
    restTargetSeconds: integer("rest_target_seconds"),
    // How long the set itself took (issue #634): Start set to End set (or to
    // the log tap), from the working set timer. Null when it wasn't used.
    workSeconds: integer("work_seconds"),
    // Seconds each full mile or km of a GPS-tracked run took (issue #1040), in
    // the unit `distance` is in. Null when the set was typed in.
    splitSeconds: integer("split_seconds").array(),
    // A calibration set (issue #912): a low-rep set near failure PRP asked
    // for (or the lifter marked) when it is unsure of the lift's e1RM. The
    // e1RM estimate and the RPE-bias term weigh it most.
    calibration: boolean("calibration").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
    supersedesId: uuid("supersedes_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    foreignKey({
      columns: [table.supersedesId],
      foreignColumns: [table.id],
      name: "sets_supersedes_id_fkey",
    }),
    index("sets_server_seq").on(table.serverSeq),
    index("sets_user_seq").on(table.userId, table.serverSeq),
    index("sets_session_exercise").on(table.sessionExerciseId),
    index("sets_supersedes").on(table.supersedesId),
    pgPolicy("sets_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("sets_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.userId} = ${authUid}`,
    }),
    // No update policy: sets are append-only (ADR-003). Deletes go through
    // the tombstone column (deleted_at), written via insert-then-supersede
    // from the client, not a real DELETE.
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// personal_records — derived cache; recomputable from `sets` alone
// ---------------------------------------------------------------------------

export const personalRecords = pgTable(
  "personal_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    kind: prKindEnum("kind").notNull(),
    value: numeric("value", { precision: 10, scale: 2 }).notNull(),
    setId: uuid("set_id").references(() => sets.id, { onDelete: "set null" }),
    achievedAt: timestamp("achieved_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("personal_records", table.userId),
    index("personal_records_server_seq").on(table.serverSeq),
    index("personal_records_user_seq").on(table.userId, table.serverSeq),
    index("personal_records_set").on(table.setId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// body_measurements — bodyweight, body fat and circumferences over time.
// `kind` is one of @jim/core's MEASUREMENT_KINDS; rows keep the unit they
// were entered in and readers convert.
// ---------------------------------------------------------------------------

export const bodyMeasurements = pgTable(
  "body_measurements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("bodyweight"),
    value: numeric("value", { precision: 7, scale: 2 }).notNull(),
    unit: measurementUnitEnum("unit").notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("body_measurements", table.userId),
    index("body_measurements_server_seq").on(table.serverSeq),
    index("body_measurements_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// gyms — places the user trains (issue #451). A user-owned, last-write-wins
// row like programs. `isDefault` marks the home gym; the app keeps at most
// one live row flagged. Equipment details (issue #450) will hang off a gym.
// ---------------------------------------------------------------------------

export const gyms = pgTable(
  "gyms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    // Where the address resolved to (issue #462), set when the user picks a
    // real place for it. Both null for a typed-only address; the Analysis
    // map only pins gyms that have them.
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    notes: text("notes"),
    isDefault: boolean("is_default").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("gyms", table.userId),
    index("gyms_server_seq").on(table.serverSeq),
    index("gyms_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// gym_cards — the membership card or key tag a gym scans at the door (issue
// #878, ADR-026), kept so the phone can show it instead. `format` is
// @jim/core's GymCardFormat and `code` the text as scanned. `code` is a door
// credential: the push route seals it (AES-256-GCM under GYM_CARD_KEY) before
// it reaches this table and the pull route opens it for the owner alone, so
// the column only ever holds ciphertext. Never read by a friend function,
// post, share, admin screen or /v1; the MCP lists cards without it.
// ---------------------------------------------------------------------------

export const gymCards = pgTable(
  "gym_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A tombstoned gym leaves gymId pointing at it; readers treat it as none.
    gymId: uuid("gym_id").references(() => gyms.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    format: text("format").notNull(),
    code: text("code").notNull(),
    color: text("color").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("gym_cards", table.userId),
    index("gym_cards_server_seq").on(table.serverSeq),
    index("gym_cards_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// injuries — a hurt area the user trains around (issue #627, CONTEXT.md),
// open from `startedOn` until the user marks it healed. `area` is one of
// @jim/core's INJURY_AREAS (a muscle or a joint); `side` is left, right or
// both for paired areas and null otherwise. Days are the user's local
// calendar days. Private: never read by social, the feed or share links.
// `exerciseRules` (issue #724) holds @jim/core InjuryExerciseRule entries,
// one per exercise; read it with `parseInjuryRules`.
// ---------------------------------------------------------------------------

export const injuries = pgTable(
  "injuries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    side: text("side"),
    startedOn: date("started_on").notNull(),
    healedOn: date("healed_on"),
    note: text("note"),
    exerciseRules: jsonb("exercise_rules").$type<InjuryExerciseRule[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("injuries", table.userId),
    index("injuries_server_seq").on(table.serverSeq),
    index("injuries_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// pain_checkins — one injury's pain level (0–10) on one local day. Logging
// again the same day updates that day's row; a day with no row has no pain
// level. Readers keep the newest row per (injury, day) in case two devices
// each wrote one offline.
// ---------------------------------------------------------------------------

export const painCheckins = pgTable(
  "pain_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    injuryId: uuid("injury_id")
      .notNull()
      .references(() => injuries.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    painLevel: smallint("pain_level").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("pain_checkins", table.userId),
    index("pain_checkins_server_seq").on(table.serverSeq),
    index("pain_checkins_user_seq").on(table.userId, table.serverSeq),
    index("pain_checkins_injury_id").on(table.injuryId),
    check("pain_checkins_pain_level_range", sql`${table.painLevel} BETWEEN 0 AND 10`),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// partner_sets — a training partner's sets, logged on this user's phone
// during one of this user's workouts (partner mode, issue #891). Kept apart
// from `sets` so a partner's lifting never reaches this user's history, PRs,
// PRP, volume or streaks. Last-write-wins like sessions; an undo tombstones
// the row. The lift is the session exercise's, so a merge or an edit that
// changes it carries the partner's sets along. `partnerName` is matched
// case-insensitively to find a partner's last time on a lift.
export const partnerSets = pgTable(
  "partner_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    sessionExerciseId: uuid("session_exercise_id")
      .notNull()
      .references(() => sessionExercises.id, { onDelete: "cascade" }),
    partnerName: text("partner_name").notNull(),
    setIndex: integer("set_index").notNull(),
    weight: numeric("weight", { precision: 7, scale: 2 }),
    reps: integer("reps"),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").default("").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("partner_sets", table.userId),
    index("partner_sets_server_seq").on(table.serverSeq),
    index("partner_sets_user_seq").on(table.userId, table.serverSeq),
    index("partner_sets_session").on(table.sessionId),
  ],
).enableRLS();

// sick_days — a local calendar day the user marked as sick (issue #779).
// Marking a day again reuses its live row; unmarking tombstones it. Readers
// treat a day as sick while any live row has it, in case two devices each
// marked it offline. Private to the user, like injuries.
// ---------------------------------------------------------------------------

export const sickDays = pgTable(
  "sick_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("sick_days", table.userId),
    index("sick_days_server_seq").on(table.serverSeq),
    index("sick_days_user_seq").on(table.userId, table.serverSeq),
    index("sick_days_user_day").on(table.userId, table.day),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// progress_photos — metadata for a private progress photo (issue #835). The
// image bytes live in the private `progress-photos` Storage bucket under
// `<user_id>/<photo_id>/{thumb,original}.jpg` (migration 0082 creates the
// bucket and its policies); `uploaded_at` is set only once both objects are
// stored. `taken_on` is the user's local day. A tombstone makes the push
// route remove both objects. Last-write-wins like other low-volume rows.
// Never read by a friend function, post, share, the MCP or /v1.
// ---------------------------------------------------------------------------

export const progressPhotos = pgTable(
  "progress_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    takenOn: date("taken_on").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    pose: text("pose"),
    note: text("note"),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
    bodyMeasurementId: uuid("body_measurement_id").references(() => bodyMeasurements.id, {
      onDelete: "set null",
    }),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    thumbPath: text("thumb_path").notNull(),
    originalPath: text("original_path").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("progress_photos", table.userId),
    index("progress_photos_server_seq").on(table.serverSeq),
    index("progress_photos_user_seq").on(table.userId, table.serverSeq),
    index("progress_photos_user_day").on(table.userId, table.takenOn),
    check(
      "progress_photos_pose_valid",
      sql`${table.pose} IS NULL OR ${table.pose} IN ('front', 'side', 'back', 'other')`,
    ),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// exercise_preferences — the user's Like or Dislike on an exercise (issue
// #795). Keyed by slug, not id, so it survives a copy-on-write clone
// (ADR-008). Setting None tombstones the row; readers take the newest live
// row per slug, in case two devices each wrote one offline.
// ---------------------------------------------------------------------------

export const exercisePreferenceEnum = pgEnum("exercise_preference", ["like", "dislike"]);

export const exercisePreferences = pgTable(
  "exercise_preferences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseSlug: text("exercise_slug").notNull(),
    preference: exercisePreferenceEnum("preference").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("exercise_preferences", table.userId),
    index("exercise_preferences_server_seq").on(table.serverSeq),
    index("exercise_preferences_user_seq").on(table.userId, table.serverSeq),
    index("exercise_preferences_user_slug").on(table.userId, table.exerciseSlug),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// scheduled_workouts — planned sessions written by the MCP server (S8's
// `schedule_workout`). Deliberately its own table rather than a `sessions`
// row with a future `startedAt`: the phone treats any `sessions` row with
// `endedAt IS NULL` as the in-progress workout to resume (see
// workout-home.tsx), so a "planned" session in that table would surface as
// a phantom active workout. Pull-only from the phone's perspective — it
// never round-trips through push.
// ---------------------------------------------------------------------------

export const scheduledWorkouts = pgTable(
  "scheduled_workouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    routineId: uuid("routine_id").references(() => routines.id, { onDelete: "cascade" }),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deviceId: text("device_id").notNull().default(""),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    serverSeq: bigint("server_seq", { mode: "number" }).notNull().default(nextSyncSeq),
  },
  (table) => [
    ...ownRowPolicies("scheduled_workouts", table.userId),
    index("scheduled_workouts_server_seq").on(table.serverSeq),
    index("scheduled_workouts_user_seq").on(table.userId, table.serverSeq),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// sync_mutations — idempotency ledger for POST /api/sync/push
// ---------------------------------------------------------------------------

export const syncMutations = pgTable(
  "sync_mutations",
  {
    id: uuid("id").primaryKey(), // client-supplied mutation_id
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // POST /api/sync/push prunes each user's old rows by this (issue #536).
    index("sync_mutations_user_applied").on(table.userId, table.appliedAt),
    ...ownRowPolicies("sync_mutations", table.userId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// Shared RLS shape: every remaining user-owned table restricts all four
// commands to rows where user_id = auth.uid() (ADR-005).
// ---------------------------------------------------------------------------

function ownRowPolicies(name: string, userId: PgColumn) {
  return [
    pgPolicy(`${name}_select_own`, {
      for: "select",
      to: authenticatedRole,
      using: sql`${userId} = ${authUid}`,
    }),
    pgPolicy(`${name}_insert_own`, {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${userId} = ${authUid}`,
    }),
    pgPolicy(`${name}_update_own`, {
      for: "update",
      to: authenticatedRole,
      using: sql`${userId} = ${authUid}`,
      withCheck: sql`${userId} = ${authUid}`,
    }),
    pgPolicy(`${name}_delete_own`, {
      for: "delete",
      to: authenticatedRole,
      using: sql`${userId} = ${authUid}`,
    }),
  ];
}

// ---------------------------------------------------------------------------
// push_subscriptions — Web Push endpoints, one per (user, browser install).
// The browser's push service wakes the service worker with these even while
// Jim is fully closed (see docs/DECISIONS.md ADR on Web Push). Written by
// POST/DELETE /api/push/subscription under RLS; read across all users only
// by the production build's release-push step, which connects as the
// migration role (scripts/send-release-push.ts).
// ---------------------------------------------------------------------------

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Per-user rather than global: an upsert across users would need to
    // update another user's row, which RLS (rightly) refuses.
    uniqueIndex("push_subscriptions_user_endpoint").on(table.userId, table.endpoint),
    ...ownRowPolicies("push_subscriptions", table.userId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// rest_timer_pushes — at most one pending "Rest complete" push per user: the
// rest period currently counting down, and which of the user's devices
// started it. POST /api/push/rest-timer upserts it and schedules a delayed
// QStash callback for `ends_at`; that callback (/api/push/rest-timer/fire)
// only sends if the row still matches, so skipping (DELETE) or restarting
// (a new upsert) a rest silently invalidates the earlier callback instead of
// needing to cancel it. See docs/DECISIONS.md ADR-014.
// ---------------------------------------------------------------------------

export const restTimerPushes = pgTable(
  "rest_timer_pushes",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [...ownRowPolicies("rest_timer_pushes", table.userId)],
).enableRLS();

// ---------------------------------------------------------------------------
// workout_idle_pushes — at most one per user (issue #648): the active
// workout's last activity, and the device that logged it. POST
// /api/push/workout-idle upserts it and schedules a QStash callback 10
// minutes later ("Still working out?"), which in turn schedules one at the
// user's auto-end time ("Workout ended"). A callback only sends while the row
// still holds the same `last_activity_at`, so a new set (a new upsert) or a
// finished workout (DELETE) quietly invalidates the earlier ones, the same
// way rest_timer_pushes works (ADR-014).
// ---------------------------------------------------------------------------

export const workoutIdlePushes = pgTable(
  "workout_idle_pushes",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").notNull(),
    endpoint: text("endpoint").notNull(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull(),
    autoEndMinutes: integer("auto_end_minutes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [...ownRowPolicies("workout_idle_pushes", table.userId)],
).enableRLS();

// ---------------------------------------------------------------------------
// night_before_pushes — the week's "Tomorrow's workout" reminders (issue
// #1036), one per user and training day. The phone computes them from its
// local program, sessions and sick days and posts the whole list; POST
// /api/push/night-before replaces the user's rows and schedules a delayed
// callback for each new or moved one. A callback only sends while its row
// still holds the same `remind_at` (ADR-014), then deletes it.
// ---------------------------------------------------------------------------

export const nightBeforePushes = pgTable(
  "night_before_pushes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The training day the reminder is for, YYYY-MM-DD local. */
    forDay: date("for_day").notNull(),
    routineId: uuid("routine_id"),
    endpoint: text("endpoint").notNull(),
    remindAt: timestamp("remind_at", { withTimezone: true }).notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.forDay] }),
    ...ownRowPolicies("night_before_pushes", table.userId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// friendships — one row per pair of users (issue #35), in either direction:
// the requester asked, the addressee accepts. Readable by both people in it;
// never written directly. Every write, and every read of a friend's data, goes
// through the SECURITY DEFINER functions in migration 0023, so the tables that
// sync pulls keep their own-rows-only RLS and never start returning a friend's
// rows into this user's IndexedDB.
// ---------------------------------------------------------------------------

export const friendships = pgTable(
  "friendships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addresseeId: uuid("addressee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: friendshipStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (table) => [
    // One row per pair, whichever of the two asked first.
    uniqueIndex("friendships_pair").on(
      sql`least(${table.requesterId}, ${table.addresseeId})`,
      sql`greatest(${table.requesterId}, ${table.addresseeId})`,
    ),
    index("friendships_addressee").on(table.addresseeId),
    check("friendships_not_self", sql`${table.requesterId} <> ${table.addresseeId}`),
    pgPolicy("friendships_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${authUid} IN (${table.requesterId}, ${table.addresseeId})`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// dismissed_friend_suggestions — a People you may know card the user closed
// (#754). Own-rows-only RLS; writes go through dismiss_friend_suggestion().
// ---------------------------------------------------------------------------

export const dismissedFriendSuggestions = pgTable(
  "dismissed_friend_suggestions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    suggestedUserId: uuid("suggested_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.suggestedUserId] }),
    pgPolicy("dismissed_friend_suggestions_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// workout_reactions — a friend's reaction to someone's finished session
// (issue #303). One row per (session, reactor); the picker replaces kind
// (issue #748).
// Like friendships, readable only by the reactor and never written directly:
// migration 0025's SECURITY DEFINER functions check the friendship on write
// and hand the session's owner counts and names rather than rows (ADR-017).
// ---------------------------------------------------------------------------

export const workoutReactions = pgTable(
  "workout_reactions",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: reactionKindEnum("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("workout_reactions_unique").on(table.sessionId, table.userId),
    index("workout_reactions_user").on(table.userId),
    pgPolicy("workout_reactions_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// posts — something a user chose to share with their friends (issue #316): a
// finished workout (`session_id` set), a personal record or an achievement,
// with an optional caption. `title` and `detail` are written by the phone,
// which has the history that describes it, and shown as is. Like friendships,
// readable only by the author and never written directly: migration 0031's
// SECURITY DEFINER functions create and delete posts, and hand friends their
// posts (ADR-017). Not synced to the phone.
// ---------------------------------------------------------------------------

export const posts = pgTable(
  "posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: postKindEnum("kind").notNull(),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    detail: text("detail"),
    caption: text("caption"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("posts_user_created").on(table.userId, table.createdAt),
    pgPolicy("posts_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// comments — what friends write under a workout or a post (issue #749). One
// of `session_id` (a workout, including one shared as a workout post) or
// `post_id` (a record or achievement post) is set. Like posts, readable only
// by the author and never written directly: migration 0063's SECURITY
// DEFINER functions check the friendship on write and hand the owner and
// their friends the thread (ADR-017). Deleted comments keep a tombstone so
// counts and the bell (issue #753) can tell them apart. Not synced.
// ---------------------------------------------------------------------------

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "cascade" }),
    postId: uuid("post_id").references(() => posts.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("comments_session").on(table.sessionId, table.createdAt),
    index("comments_post").on(table.postId, table.createdAt),
    index("comments_user").on(table.userId),
    check("comments_one_target", sql`num_nonnulls(${table.sessionId}, ${table.postId}) = 1`),
    pgPolicy("comments_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// One reaction per person per comment (issue #749); picking another emoji
// replaces it. Written only through migration 0063's functions.
export const commentReactions = pgTable(
  "comment_reactions",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: reactionKindEnum("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("comment_reactions_unique").on(table.commentId, table.userId),
    index("comment_reactions_user").on(table.userId),
    pgPolicy("comment_reactions_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// One reaction per person on a friend's record or achievement post (issue
// #748). Workout posts react through their session. Written only through
// migration 0065's functions.
export const postReactions = pgTable(
  "post_reactions",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: reactionKindEnum("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("post_reactions_unique").on(table.postId, table.userId),
    index("post_reactions_user").on(table.userId),
    pgPolicy("post_reactions_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// share_links — a routine or program frozen into a read-only snapshot that
// anyone signed in can open by its link (issue #254). The id is the link: a
// random v4 uuid, so links can't be guessed or listed. The sharer reads and
// deletes (revokes) their own links under RLS; there's no update policy, so
// a snapshot never changes once written. Anyone else reads one only through
// migration 0036's SECURITY DEFINER function, by its id, and gets the
// snapshot and the sharer's username, nothing more. Not synced to the phone.
// ---------------------------------------------------------------------------

export const shareLinks = pgTable(
  "share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: shareKindEnum("kind").notNull(),
    name: text("name").notNull(),
    // @jim/core's ShareSnapshot, checked with parseShareSnapshot on the way in.
    snapshot: jsonb("snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("share_links_user_created").on(table.userId, table.createdAt),
    pgPolicy("share_links_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("share_links_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("share_links_delete_own", {
      for: "delete",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// personal_access_tokens — long-lived bearer tokens for MCP clients that
// can't do OAuth (issue #246). Only a SHA-256 hash of each token is stored;
// the plaintext is shown once, when it's created. Managed from Settings via
// /api/access-tokens under RLS, and never synced to the phone. The MCP server
// resolves a presented token to its owner through migration 0027's SECURITY
// DEFINER function, then runs every tool as that user under RLS, the same
// as an OAuth session (ADR-006).
// ---------------------------------------------------------------------------

export const personalAccessTokens = pgTable(
  "personal_access_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    // The token's first few characters, to tell tokens apart in the list.
    tokenPrefix: text("token_prefix").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Null never expires.
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // "read" tokens can only read (issue #736): every MCP write tool refuses
    // them, and the /v1 API is all reads. "read_write" can call every tool.
    scope: text("scope").notNull().default("read_write"),
  },
  (table) => [
    uniqueIndex("personal_access_tokens_hash").on(table.tokenHash),
    index("personal_access_tokens_user").on(table.userId),
    check("personal_access_tokens_scope", sql`${table.scope} IN ('read', 'read_write')`),
    ...ownRowPolicies("personal_access_tokens", table.userId),
  ],
).enableRLS();

/**
 * Every "What's new" push the production build sent (issue #668), so
 * scripts/send-release-push.ts can send at most one a day, and only when
 * LATEST_RELEASE_NOTE changed. `audience` says who it went to: "daily" (the
 * default, at most once a day) or "every_deploy" (users who asked for every
 * new note, issue #702). RLS is on with no policies: only that build script,
 * on the migration role, reads or writes it.
 */
export const releasePushes = pgTable("release_pushes", {
  id: uuid("id").primaryKey().defaultRandom(),
  note: text("note").notNull(),
  audience: text("audience").notNull().default("daily"),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * OAuth clients the MCP server registered through dynamic client
 * registration (issue #499). Kept here rather than in the server's memory so
 * a deploy doesn't forget them and break every connector's token refresh.
 * RLS is on with no policies: the only way in is migration 0047's SECURITY
 * DEFINER functions, since a client registers before anyone has signed in.
 */
export const mcpOauthClients = pgTable("mcp_oauth_clients", {
  clientId: text("client_id").primaryKey(),
  registration: jsonb("registration").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * One row per feedback submission (issue #504), so POST /api/feedback can
 * cap how many GitHub issues one account files an hour. Users can read and
 * add their own rows but not update or delete them, which would reset the cap.
 */
export const feedbackSubmissions = pgTable(
  "feedback_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("feedback_submissions_user_created").on(table.userId, table.createdAt),
    pgPolicy("feedback_submissions_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("feedback_submissions_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

/**
 * Every write an admin makes on someone's behalf (issue #806), from /admin
 * and the admin MCP tools alike: who did it, to whom, what changed. Kept
 * forever. RLS is on with no policies: only the server's own connection,
 * after its admin check, reads or writes it.
 */
export const adminAudit = pgTable(
  "admin_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    // Null for an action on every account (an "update app for everyone").
    targetUserId: uuid("target_user_id").references(() => users.id, { onDelete: "set null" }),
    // e.g. "settings.update", "role.set", "app.update".
    action: text("action").notNull(),
    // The setting or column touched, when the action has one.
    field: text("field"),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
    // "web" or "mcp".
    via: text("via").notNull().default("web"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("admin_audit_created").on(table.createdAt),
    index("admin_audit_target").on(table.targetUserId, table.createdAt),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// telemetry_events — self-hosted telemetry for the admin console (issue
// #809): client errors, sync failures, Web Vitals, cold starts, server 5xx
// and MCP tool errors. Kept 30 days (see apps/web/lib/telemetry/server.ts).
// RLS is on with no policies: only the server's own connection reads or
// writes it, so every row has passed POST /api/telemetry's checks or was
// recorded by the server itself.
// ---------------------------------------------------------------------------
export const telemetryEvents = pgTable(
  "telemetry_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Null for server errors that aren't tied to a signed-in request.
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    // "error" | "sync_failure" | "vital" | "cold_start" | "server_error" | "mcp_error"
    kind: text("kind").notNull(),
    // The error's name, the vital (LCP, INP, CLS, TTFB, FCP), or the MCP tool.
    name: text("name").notNull(),
    message: text("message"),
    // Groups the same failure across users (lib/telemetry/fingerprint.ts).
    fingerprint: text("fingerprint"),
    // A vital's or cold start's value (ms, or unitless for CLS).
    value: doublePrecision("value"),
    appVersion: text("app_version"),
    path: text("path"),
    detail: jsonb("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("telemetry_events_kind_created").on(table.kind, table.createdAt),
    index("telemetry_events_fingerprint").on(table.fingerprint, table.createdAt),
    index("telemetry_events_created").on(table.createdAt),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// app_opens — one row per account per UTC day the app synced (issue #810):
// the admin Overview's "opened" active users and its app version spread.
// Written by GET /api/sync/pull as the user, at most once an hour or when
// the version changes.
// ---------------------------------------------------------------------------
export const appOpens = pgTable(
  "app_opens",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    appVersion: text("app_version"),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.day] }),
    index("app_opens_day").on(table.day),
    ...ownRowPolicies("app_opens", table.userId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// strava_connections — a user's Strava link (issue #836). RLS is on with no
// policies, so the app and PostgREST can't read it: the OAuth tokens are
// server-only. The routes reach it with the server's own connection after the
// signed-in user check (ADR-023). Tokens are AES-256-GCM encrypted under
// STRAVA_TOKEN_KEY.
// ---------------------------------------------------------------------------
export const stravaConnections = pgTable("strava_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  athleteId: text("athlete_id").notNull(),
  athleteName: text("athlete_name"),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  scope: text("scope"),
  autoPost: boolean("auto_post").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

// ---------------------------------------------------------------------------
// strava_activities — one row per workout sent to Strava (issue #836), the
// idempotency record: the post callback claims the row (queued|failed →
// posting) in one statement and only calls Strava when the claim succeeds
// and no activity id is stored. Server-only like strava_connections. The row
// outlives a deleted workout, so a restore never posts it twice.
// ---------------------------------------------------------------------------
export const stravaActivities = pgTable(
  "strava_activities",
  {
    sessionId: uuid("session_id")
      .primaryKey()
      .references(() => sessions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // "queued" | "posting" | "posted" | "failed"
    status: text("status").notNull().default("queued"),
    stravaActivityId: text("strava_activity_id"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("strava_activities_user").on(table.userId),
    check(
      "strava_activities_status_check",
      sql`${table.status} IN ('queued', 'posting', 'posted', 'failed')`,
    ),
  ],
).enableRLS();

/**
 * Delayed jobs for the self-hosted scheduler (issue #897, ADR-028): the
 * Postgres stand-in for Upstash QStash. Each row is one HTTP callback to the
 * web app (`path`, e.g. /api/push/rest-timer/fire) with a JSON body, due at
 * `run_at`. The scheduler worker (src/scheduler-worker.ts) claims due rows
 * with FOR UPDATE SKIP LOCKED, POSTs them signed with JIM_SCHEDULER_SECRET,
 * and retries with backoff like QStash. Only used when QSTASH_TOKEN is unset.
 * RLS is on with no policies: only the server's own connection reaches it.
 */
export const scheduledJobs = pgTable(
  "scheduled_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    path: text("path").notNull(),
    body: jsonb("body").notNull(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    retries: integer("retries").notNull().default(3),
    attempts: integer("attempts").notNull().default(0),
    /** Same key while a job is pending → enqueued once (QStash's deduplication id). */
    dedupKey: text("dedup_key"),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("scheduled_jobs_due_idx").on(t.runAt).where(sql`done_at IS NULL`),
    uniqueIndex("scheduled_jobs_dedup_idx").on(t.dedupKey),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// garmin_connections — one linked Garmin Connect account per user (issue
// #966, ADR-030). Server-only like strava_connections: RLS on, no policies,
// tokens sealed with GARMIN_TOKEN_KEY. The row stays when Garmin signs Jim
// out (`signed_out_at` set, tokens cleared), so the switches survive a
// reconnect; it goes when the user disconnects.
// ---------------------------------------------------------------------------
export const garminConnections = pgTable("garmin_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Garmin's id for the account; pushed data carries it instead of a token. */
  garminUserId: text("garmin_user_id").notNull().unique(),
  accessTokenEnc: text("access_token_enc"),
  refreshTokenEnc: text("refresh_token_enc"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
  /**
   * The user's own Garmin personal API key, sealed (issue #972), when that's
   * how they connected. Garmin pushes nothing for these; Jim asks for the
   * data. `garmin_user_id` then starts with "personal:", which also tells a
   * key that stopped working from a sign-in that did.
   */
  apiKeyEnc: text("api_key_enc"),
  /** When Jim last started asking, which is what spaces the requests out. */
  pullStartedAt: timestamp("pull_started_at", { withTimezone: true }),
  /** When it last got everything; the next pull starts a little before it. */
  pulledAt: timestamp("pulled_at", { withTimezone: true }),
  workoutHeartRate: boolean("workout_heart_rate").notNull().default(true),
  readiness: boolean("readiness").notNull().default(true),
  cardioKinds: text("cardio_kinds")
    .array()
    .notNull()
    .default(sql`'{run,ride,swim,row,elliptical,stairs}'::text[]`),
  bodyweight: boolean("bodyweight").notNull().default(true),
  /**
   * When the user let Claude read their Garmin data, or null. Garmin's
   * developer agreement asks for explicit consent that can be withdrawn.
   */
  claudeConsentAt: timestamp("claude_consent_at", { withTimezone: true }),
  lastDataAt: timestamp("last_data_at", { withTimezone: true }),
  signedOutAt: timestamp("signed_out_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

// ---------------------------------------------------------------------------
// garmin_key_attempts — personal API keys tried this hour, per user (issue
// #972): each try is a request to Garmin (#504). Server-only.
// ---------------------------------------------------------------------------
export const garminKeyAttempts = pgTable("garmin_key_attempts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(1),
}).enableRLS();

// ---------------------------------------------------------------------------
// garmin_activities — activities Garmin pushed (issue #966). `session_id` is
// the workout it was recorded during, matched by time or picked by the user;
// an activity without one shows in History by itself. `samples` is
// [seconds, bpm, meters][] thinned to about 1,200 points. Server-only: read
// through /api/garmin and the MCP, never part of sync, posts or friends.
// ---------------------------------------------------------------------------
export const garminActivities = pgTable(
  "garmin_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    kind: text("kind").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    durationSeconds: integer("duration_seconds").notNull(),
    averageHeartRate: integer("average_heart_rate"),
    maxHeartRate: integer("max_heart_rate"),
    calories: integer("calories"),
    distanceMeters: doublePrecision("distance_meters"),
    deviceName: text("device_name"),
    samples: jsonb("samples").$type<[number, number | null, number | null][]>(),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
    /** The user picked or removed the workout, so matching by time leaves it alone. */
    matchedByUser: boolean("matched_by_user").notNull().default(false),
    /** "Remove from Jim": kept as a marker so a re-sent copy stays gone. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("garmin_activities_user_activity").on(table.userId, table.activityId),
    index("garmin_activities_user_started").on(table.userId, table.startedAt),
    index("garmin_activities_session").on(table.sessionId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// garmin_days — sleep, HRV, resting heart rate and Body Battery per day of
// the lifter's own calendar (issue #966), the input to readiness. Readiness
// itself is never stored: it's a pure function of these rows.
// ---------------------------------------------------------------------------
export const garminDays = pgTable(
  "garmin_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    sleepSeconds: integer("sleep_seconds"),
    deepSeconds: integer("deep_seconds"),
    lightSeconds: integer("light_seconds"),
    remSeconds: integer("rem_seconds"),
    awakeSeconds: integer("awake_seconds"),
    sleepSpans:
      jsonb("sleep_spans").$type<["awake" | "rem" | "light" | "deep", number, number][]>(),
    hrv: integer("hrv"),
    restingHeartRate: integer("resting_heart_rate"),
    bodyBattery: integer("body_battery"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.day] })],
).enableRLS();

// ---------------------------------------------------------------------------
// Co-op live workouts (issue #976). A host opens a group from the start sheet
// and shares its link (`code`); friends who open it join, each lifting their
// own workout on their own phone. Every member's phone posts a small summary
// of its workout (`state`, @jim/core's CoopState) while the workout is open,
// and reads everyone else's back. Sets never leave their owner's own tables:
// the summary is all another member sees. Not synced to the phone.
//
// RLS lets a user create their own groups and read or update their own member
// row. Opening a group by its code, joining it, reading the other members and
// cheering run through migration 0101's SECURITY DEFINER functions, which
// check the caller is a member first.
// ---------------------------------------------------------------------------

export const coopGroups = pgTable(
  "coop_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The link: 8 characters from an unambiguous alphabet (@jim/core's coop code).
    code: text("code").notNull().unique(),
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The host's routine frozen as @jim/core's ShareSnapshot, so a friend can
    // start the same lifts with their own weights.
    snapshot: jsonb("snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("coop_groups_host").on(table.hostId, table.createdAt),
    pgPolicy("coop_groups_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.hostId} = ${authUid}`,
    }),
    pgPolicy("coop_groups_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.hostId} = ${authUid}`,
    }),
  ],
).enableRLS();

export const coopMembers = pgTable(
  "coop_members",
  {
    coopId: uuid("coop_id")
      .notNull()
      .references(() => coopGroups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The member's own workout, once it has started.
    sessionId: uuid("session_id"),
    // @jim/core's CoopState, checked with parseCoopState on the way in.
    state: jsonb("state"),
    stateAt: timestamp("state_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.coopId, table.userId] }),
    index("coop_members_user").on(table.userId),
    pgPolicy("coop_members_select_own", {
      for: "select",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("coop_members_insert_own", {
      for: "insert",
      to: authenticatedRole,
      withCheck: sql`${table.userId} = ${authUid}`,
    }),
    pgPolicy("coop_members_update_own", {
      for: "update",
      to: authenticatedRole,
      using: sql`${table.userId} = ${authUid}`,
      withCheck: sql`${table.userId} = ${authUid}`,
    }),
  ],
).enableRLS();

export const coopCheers = pgTable(
  "coop_cheers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coopId: uuid("coop_id")
      .notNull()
      .references(() => coopGroups.id, { onDelete: "cascade" }),
    fromId: uuid("from_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("coop_cheers_to").on(table.coopId, table.toId, table.createdAt)],
).enableRLS();
