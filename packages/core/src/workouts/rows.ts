import type { MeasurementUnit } from "../body/measurements";
import type { DprSuggestion } from "../dpr/suggestion";
import type { InjuryExerciseRule } from "../injuries/exercise-rules";
import type { ProgressionRule } from "../progression/rules";

/*
 * The synced rows a workout reads and writes, as both clients store them.
 * They mirror packages/db's tables by hand, because db depends on core; the
 * web's workout store (apps/web/lib/sessions/store.ts) maps between the two
 * without a cast, so a column that drifts fails its typecheck. Optional
 * columns are ones a row cached before they existed doesn't carry.
 */

interface Synced {
  id: string;
  userId: string;
  updatedAt: Date;
  deviceId: string;
  deletedAt: Date | null;
  serverSeq: number;
}

type Muscle =
  | "abdominals"
  | "abductors"
  | "adductors"
  | "biceps"
  | "calves"
  | "chest"
  | "forearms"
  | "glutes"
  | "hamstrings"
  | "hip flexors"
  | "lats"
  | "lower back"
  | "middle back"
  | "neck"
  | "quadriceps"
  | "shoulders"
  | "traps"
  | "triceps";

export interface SessionRow extends Synced {
  routineId: string | null;
  name: string | null;
  startedAt: Date;
  endedAt: Date | null;
  notes: string | null;
  bodyweight: string | null;
  intensity: "light" | "maintain" | "push" | null;
  gymId?: string | null;
  stravaPost?: boolean | null;
  partnerName?: string | null;
}

export interface SessionExerciseRow extends Synced {
  sessionId: string;
  exerciseId: string;
  position: number;
  supersetGroup: number | null;
  notes: string | null;
  stickyNote: string | null;
  restSeconds: number | null;
  warmupSets: number | null;
  addedSets?: number | null;
  skippedSetIndices?: number[] | null;
  tempo?: string | null;
  dprSuggestion?: DprSuggestion | null;
}

/** Append-only (ADR-003): an edit or a delete is a new row naming the one it supersedes. */
export interface SetRow extends Omit<Synced, "updatedAt" | "deviceId"> {
  sessionExerciseId: string;
  setIndex: number;
  kind: "warmup" | "working" | "drop" | "failure";
  weight: string | null;
  reps: number | null;
  durationSeconds: number | null;
  distance: string | null;
  rpe: string | null;
  rir: number | null;
  restSeconds: number | null;
  restTargetSeconds: number | null;
  workSeconds: number | null;
  calibration?: boolean;
  completedAt: Date;
  supersedesId: string | null;
}

export interface PersonalRecordRow extends Synced {
  exerciseId: string;
  kind: "weight" | "1rm" | "volume" | "reps_at_weight";
  value: string;
  setId: string | null;
  achievedAt: Date;
}

export interface RoutineRow extends Synced {
  name: string;
  notes: string | null;
  position: number;
  folder: string | null;
  kind: "strength" | "warmup";
  warmupRoutineId: string | null;
  warmupMinutes: number | null;
  iconShape:
    | "square"
    | "triangle"
    | "squircle"
    | "circle"
    | "diamond"
    | "pentagon"
    | "hexagon"
    | "octagon"
    | "star";
  iconColor: "blue" | "green" | "orange" | "pink" | "red" | "amber" | "teal" | "indigo";
  oneOff: boolean;
  oneOffExpiresAt: Date | null;
  oneOffDay: string | null;
  createdAt: Date;
}

export interface RoutineExerciseRow extends Synced {
  routineId: string;
  exerciseId: string;
  position: number;
  supersetGroup: number | null;
  targetSets: number | null;
  targetRepsLow: number | null;
  targetRepsHigh: number | null;
  targetRestSeconds: number | null;
  targetDurationSeconds: number | null;
  targetWeight: string | null;
  progressionRule: ProgressionRule | null;
  tempo?: string | null;
  notes: string | null;
}

/** Catalog exercises have no owner; the user's own do. */
export interface ExerciseRow extends Omit<Synced, "userId" | "deletedAt"> {
  ownerId: string | null;
  slug: string;
  name: string;
  aliases: string[];
  primaryMuscles: Muscle[];
  secondaryMuscles: Muscle[];
  primaryTargets?: string[];
  secondaryTargets?: string[];
  equipment: string | null;
  mechanic: "compound" | "isolation" | null;
  force: "push" | "pull" | "static" | null;
  level: "intermediate" | "beginner" | "expert" | null;
  trackingType:
    | "bodyweight"
    | "weight_reps"
    | "time"
    | "distance"
    | "weighted_bodyweight"
    | "distance_time";
  category: "strength" | "warmup" | "cardio";
  instructions: string[];
  imageUrls: string[];
  videoUrl: string | null;
  machineBrand?: string | null;
  machineModel?: string | null;
  pulleyType?: "single" | "double" | null;
  gymId?: string | null;
  isArchived: boolean;
  createdAt: Date;
}

export interface ProgramRow extends Synced {
  name: string;
  notes: string | null;
  mode: "sequence" | "weekly";
  position: number;
  isActive: boolean;
  durationWeeks: number | null;
  activatedAt: Date | null;
  dprGoal?: "size" | "strength" | "both";
  createdAt: Date;
}

export interface DprBlockRow extends Synced {
  startedAt: Date;
  weeks: number;
  endsAt: Date;
  status: "active" | "deload" | "completed";
  aggressiveness: "conservative" | "moderate" | "aggressive";
  experience: "novice" | "intermediate" | "advanced";
  volumeMode: boolean;
  rolling: boolean;
  programId: string | null;
  createdAt: Date;
}

export interface DprBlockLiftRow extends Synced {
  blockId: string;
  exerciseId: string;
  position: number;
  baselineE1rm: string | null;
  goalE1rm: string | null;
}

export interface InjuryRow extends Synced {
  area: string;
  side: string | null;
  startedOn: string;
  healedOn: string | null;
  note: string | null;
  exerciseRules: InjuryExerciseRule[];
  createdAt: Date;
}

export interface SickDayRow extends Synced {
  day: string;
  note: string | null;
  createdAt: Date;
}

export interface BodyMeasurementRow extends Synced {
  kind: string;
  value: string;
  /** The unit it was entered in; readers convert. */
  unit: MeasurementUnit;
  measuredAt: Date;
}

export interface ExercisePreferenceRow extends Synced {
  exerciseSlug: string;
  preference: "like" | "dislike";
  createdAt: Date;
}

/** The account's settings (GET /api/settings): one cached copy on each device, not a synced row. */
export interface AccountSettings {
  units: "lb" | "kg";
  defaultBarWeight: string;
  availablePlates: string[];
  defaultRestSeconds: number;
  defaultSetCount: number;
  weekStart: number;
  weeklyWorkoutGoal: number;
  colorScheme: "system" | "light" | "dark";
  accentColor: "zinc" | "blue" | "green" | "purple" | "orange" | "rose" | "pink";
  fontFamily: "sans" | "serif" | "mono";
  cardStyle: "plain" | "glass";
  showPaceTracker: boolean;
  advancedFeatures: boolean;
  showRpe: boolean;
  showStrengthHints: boolean;
  showSetTypes: boolean;
  showRestStats: boolean;
  showMuscleDetail: boolean;
  showSetTimer: boolean;
  showTempo: boolean;
  tempoCues: boolean;
  tempoCueStyle: "voice" | "sounds";
  tempoCountReps: boolean;
  showPartnerMode: boolean;
  showInjuryRules: boolean;
  injuriesAffectPrp: boolean;
  showInjuryHints: boolean;
  autoEndWorkoutMinutes: number | null;
  pushRestTimer: boolean;
  pushWorkoutReminders: boolean;
  pushWhatsNew: boolean;
  pushWhatsNewEveryDeploy: boolean;
  onboardedAt: Date | null;
  sex: "male" | "female" | null;
  birthdate: string | null;
  heightCm: string | null;
  bodyweight: string | null;
  dprEnabled: boolean;
  dprAggressiveness: "conservative" | "moderate" | "aggressive";
  dprExperience: "novice" | "intermediate" | "advanced" | null;
  dprEquipmentIncrements: Record<string, Record<string, number>>;
  dprDefaultRepLow: number;
  dprDefaultRepHigh: number;
  dprPromptDismissedAt: Date | null;
  dprTierOverrides: Record<string, "main" | "secondary" | "accessory">;
  /** Corrected machine weight steps, by exercise and gym (issue #852). */
  machineSteps: Record<string, Record<string, { start: number; step: number; units: "lb" | "kg" }>>;
  dprRotation: {
    count?: number | null;
    pins?: string[];
    skips?: { exerciseId: string; week: string }[];
  };
  dprPlateau: { steps?: unknown[]; snoozes?: unknown[] };
}
