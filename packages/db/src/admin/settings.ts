import {
  isMachineStep,
  isValidAutoEndMinutes,
  isValidDefaultSetCount,
  isValidPlateauConfig,
  isValidRotationConfig,
  isValidTimeZone,
  isValidWeeklyWorkoutGoal,
} from "@jim/core";
import type { users } from "../index";

/**
 * The settings a user (or an admin on their behalf, issue #807) can read and
 * change: the payload shape, its validator and the column patch it becomes.
 * Shared by PATCH /api/settings and the admin console so both accept exactly
 * the same values.
 */

const UNITS = new Set(["lb", "kg"]);
const COLOR_SCHEMES = new Set(["system", "light", "dark"]);
const ACCENT_COLORS = new Set(["zinc", "blue", "green", "purple", "orange", "rose", "pink"]);
const FONT_FAMILIES = new Set(["sans", "serif", "mono"]);
const CARD_STYLES = new Set(["plain", "glass"]);
const TEMPO_CUE_STYLES = new Set(["voice", "sounds"]);
const SEXES = new Set(["male", "female"]);
const DPR_AGGRESSIVENESS = new Set(["conservative", "moderate", "aggressive"]);
const DPR_EXPERIENCE = new Set(["novice", "intermediate", "advanced"]);
const DPR_EQUIPMENT_BUCKETS = new Set([
  "barbell",
  "ez-bar",
  "dumbbell",
  "machine",
  "cable",
  "kettlebell",
  "other",
]);
const BIRTHDATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** A 24-hour "HH:MM" local time (issue #1036). */
const REMINDER_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function isReminderTime(value: unknown): boolean {
  return typeof value === "string" && REMINDER_TIME_PATTERN.test(value);
}

export interface SettingsPayload {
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
  pushNightBefore: boolean;
  /** "HH:MM" local, or null for Smart (issue #1036). */
  nightBeforeTime: string | null;
  nightBeforePrp: boolean;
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
  dprPromptDismissedAt: string | null;
  dprTierOverrides: Record<string, "main" | "secondary" | "accessory">;
  machineSteps: Record<string, Record<string, { start: number; step: number; units: "lb" | "kg" }>>;
  /** PRP's rotation config (issue #910): manual count, pins and skips. */
  dprRotation: {
    count?: number | null;
    pins?: string[];
    skips?: { exerciseId: string; week: string }[];
  };
  /** PRP's plateau ladder (issue #914): accepted rungs and "Not now"s. */
  dprPlateau: { steps?: unknown[]; snoozes?: unknown[] };
  onboardedAt: string | null;
  /** The phone's IANA zone (issue #511); the server's week math uses it. */
  timeZone: string | null;
}

export function toSettingsPayload(row: typeof users.$inferSelect): SettingsPayload {
  return {
    units: row.units,
    defaultBarWeight: row.defaultBarWeight,
    availablePlates: row.availablePlates,
    defaultRestSeconds: row.defaultRestSeconds,
    defaultSetCount: row.defaultSetCount,
    weekStart: row.weekStart,
    weeklyWorkoutGoal: row.weeklyWorkoutGoal,
    colorScheme: row.colorScheme,
    accentColor: row.accentColor,
    fontFamily: row.fontFamily,
    cardStyle: row.cardStyle,
    showPaceTracker: row.showPaceTracker,
    advancedFeatures: row.advancedFeatures,
    showRpe: row.showRpe,
    showStrengthHints: row.showStrengthHints,
    showSetTypes: row.showSetTypes,
    showRestStats: row.showRestStats,
    showMuscleDetail: row.showMuscleDetail,
    showSetTimer: row.showSetTimer,
    showTempo: row.showTempo,
    tempoCues: row.tempoCues,
    tempoCueStyle: row.tempoCueStyle,
    tempoCountReps: row.tempoCountReps,
    showPartnerMode: row.showPartnerMode,
    showInjuryRules: row.showInjuryRules,
    injuriesAffectPrp: row.injuriesAffectPrp,
    showInjuryHints: row.showInjuryHints,
    autoEndWorkoutMinutes: row.autoEndWorkoutMinutes,
    pushRestTimer: row.pushRestTimer,
    pushWorkoutReminders: row.pushWorkoutReminders,
    pushWhatsNew: row.pushWhatsNew,
    pushWhatsNewEveryDeploy: row.pushWhatsNewEveryDeploy,
    pushNightBefore: row.pushNightBefore,
    nightBeforeTime: row.nightBeforeTime,
    nightBeforePrp: row.nightBeforePrp,
    sex: row.sex,
    birthdate: row.birthdate,
    heightCm: row.heightCm,
    bodyweight: row.bodyweight,
    dprEnabled: row.dprEnabled,
    dprAggressiveness: row.dprAggressiveness,
    dprExperience: row.dprExperience,
    dprEquipmentIncrements: row.dprEquipmentIncrements,
    dprDefaultRepLow: row.dprDefaultRepLow,
    dprDefaultRepHigh: row.dprDefaultRepHigh,
    dprPromptDismissedAt: row.dprPromptDismissedAt?.toISOString() ?? null,
    dprTierOverrides: row.dprTierOverrides,
    machineSteps: row.machineSteps,
    dprRotation: row.dprRotation,
    dprPlateau: row.dprPlateau,
    onboardedAt: row.onboardedAt?.toISOString() ?? null,
    timeZone: row.timeZone,
  };
}

export function isValidSettingsPatch(body: unknown): body is Partial<SettingsPayload> {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as Record<string, unknown>;

  if ("units" in candidate && !UNITS.has(candidate.units as string)) return false;
  if ("defaultBarWeight" in candidate) {
    const n = Number(candidate.defaultBarWeight);
    if (!Number.isFinite(n) || n <= 0) return false;
  }
  if ("availablePlates" in candidate) {
    if (!Array.isArray(candidate.availablePlates) || candidate.availablePlates.length === 0) {
      return false;
    }
    // Accepts numeric strings too — that's the shape the client's own cached
    // settings row uses (Postgres numeric round-trips as a string), and
    // rejecting it was how the old profile form's Save hit "Invalid settings
    // payload".
    const allPositive = candidate.availablePlates.every((p) => {
      if (typeof p !== "number" && typeof p !== "string") return false;
      const n = Number(p);
      return p !== "" && Number.isFinite(n) && n > 0;
    });
    if (!allPositive) return false;
  }
  if ("defaultRestSeconds" in candidate) {
    const n = candidate.defaultRestSeconds;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return false;
  }
  if ("defaultSetCount" in candidate && !isValidDefaultSetCount(candidate.defaultSetCount)) {
    return false;
  }
  if ("weekStart" in candidate) {
    const n = candidate.weekStart;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 6) return false;
  }
  if ("weeklyWorkoutGoal" in candidate && !isValidWeeklyWorkoutGoal(candidate.weeklyWorkoutGoal)) {
    return false;
  }
  if ("colorScheme" in candidate && !COLOR_SCHEMES.has(candidate.colorScheme as string)) {
    return false;
  }
  if ("accentColor" in candidate && !ACCENT_COLORS.has(candidate.accentColor as string)) {
    return false;
  }
  if ("fontFamily" in candidate && !FONT_FAMILIES.has(candidate.fontFamily as string)) {
    return false;
  }
  if ("cardStyle" in candidate && !CARD_STYLES.has(candidate.cardStyle as string)) {
    return false;
  }
  if ("showPaceTracker" in candidate && typeof candidate.showPaceTracker !== "boolean") {
    return false;
  }
  if ("advancedFeatures" in candidate && typeof candidate.advancedFeatures !== "boolean") {
    return false;
  }
  if ("showRpe" in candidate && typeof candidate.showRpe !== "boolean") {
    return false;
  }
  if ("showStrengthHints" in candidate && typeof candidate.showStrengthHints !== "boolean") {
    return false;
  }
  if ("showSetTypes" in candidate && typeof candidate.showSetTypes !== "boolean") {
    return false;
  }
  if ("showRestStats" in candidate && typeof candidate.showRestStats !== "boolean") {
    return false;
  }
  if ("showSetTimer" in candidate && typeof candidate.showSetTimer !== "boolean") {
    return false;
  }
  if ("showTempo" in candidate && typeof candidate.showTempo !== "boolean") {
    return false;
  }
  if ("tempoCues" in candidate && typeof candidate.tempoCues !== "boolean") {
    return false;
  }
  if ("tempoCueStyle" in candidate && !TEMPO_CUE_STYLES.has(candidate.tempoCueStyle as string)) {
    return false;
  }
  if ("tempoCountReps" in candidate && typeof candidate.tempoCountReps !== "boolean") {
    return false;
  }
  if ("showPartnerMode" in candidate && typeof candidate.showPartnerMode !== "boolean") {
    return false;
  }
  if ("showInjuryRules" in candidate && typeof candidate.showInjuryRules !== "boolean") {
    return false;
  }
  if ("showMuscleDetail" in candidate && typeof candidate.showMuscleDetail !== "boolean") {
    return false;
  }
  if ("injuriesAffectPrp" in candidate && typeof candidate.injuriesAffectPrp !== "boolean") {
    return false;
  }
  if ("showInjuryHints" in candidate && typeof candidate.showInjuryHints !== "boolean") {
    return false;
  }
  for (const key of [
    "pushRestTimer",
    "pushWorkoutReminders",
    "pushWhatsNew",
    "pushWhatsNewEveryDeploy",
    "pushNightBefore",
    "nightBeforePrp",
  ] as const) {
    if (key in candidate && typeof candidate[key] !== "boolean") return false;
  }
  if (
    "nightBeforeTime" in candidate &&
    candidate.nightBeforeTime !== null &&
    !isReminderTime(candidate.nightBeforeTime)
  ) {
    return false;
  }
  if (
    "autoEndWorkoutMinutes" in candidate &&
    !isValidAutoEndMinutes(candidate.autoEndWorkoutMinutes)
  ) {
    return false;
  }
  if ("sex" in candidate && candidate.sex !== null && !SEXES.has(candidate.sex as string)) {
    return false;
  }
  if (
    "birthdate" in candidate &&
    candidate.birthdate !== null &&
    (typeof candidate.birthdate !== "string" || !BIRTHDATE_PATTERN.test(candidate.birthdate))
  ) {
    return false;
  }
  if ("heightCm" in candidate && candidate.heightCm !== null) {
    const n = Number(candidate.heightCm);
    if (!Number.isFinite(n) || n <= 0) return false;
  }
  if ("bodyweight" in candidate && candidate.bodyweight !== null) {
    const n = Number(candidate.bodyweight);
    if (!Number.isFinite(n) || n <= 0) return false;
  }
  if ("dprEnabled" in candidate && typeof candidate.dprEnabled !== "boolean") return false;
  if (
    "dprAggressiveness" in candidate &&
    !DPR_AGGRESSIVENESS.has(candidate.dprAggressiveness as string)
  ) {
    return false;
  }
  if (
    "dprExperience" in candidate &&
    candidate.dprExperience !== null &&
    !DPR_EXPERIENCE.has(candidate.dprExperience as string)
  ) {
    return false;
  }
  if (
    "dprEquipmentIncrements" in candidate &&
    !isValidIncrements(candidate.dprEquipmentIncrements)
  ) {
    return false;
  }
  for (const key of ["dprDefaultRepLow", "dprDefaultRepHigh"] as const) {
    if (key in candidate) {
      const n = candidate[key];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 100) return false;
    }
  }
  if (
    typeof candidate.dprDefaultRepLow === "number" &&
    typeof candidate.dprDefaultRepHigh === "number" &&
    candidate.dprDefaultRepLow > candidate.dprDefaultRepHigh
  ) {
    return false;
  }
  if ("dprTierOverrides" in candidate && !isValidTierOverrides(candidate.dprTierOverrides)) {
    return false;
  }
  if ("machineSteps" in candidate && !isValidMachineSteps(candidate.machineSteps)) {
    return false;
  }
  if ("dprRotation" in candidate && !isValidRotationConfig(candidate.dprRotation)) {
    return false;
  }
  if ("dprPlateau" in candidate && !isValidPlateauConfig(candidate.dprPlateau)) {
    return false;
  }
  if ("dprPromptDismissedAt" in candidate && candidate.dprPromptDismissedAt !== null) {
    const value = candidate.dprPromptDismissedAt;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return false;
  }
  if ("onboardedAt" in candidate && candidate.onboardedAt !== null) {
    const value = candidate.onboardedAt;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return false;
  }
  if (
    "timeZone" in candidate &&
    (typeof candidate.timeZone !== "string" || !isValidTimeZone(candidate.timeZone))
  ) {
    return false;
  }
  return true;
}

/** `{ [bucket]: { lb?: n, kg?: n } }` with known buckets and positive steps. */
const LIFT_TIER_VALUES = new Set(["main", "secondary", "accessory"]);

function isValidTierOverrides(
  value: unknown,
): value is Record<string, "main" | "secondary" | "accessory"> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((tier) => LIFT_TIER_VALUES.has(tier as string));
}

/** `{ [exerciseId]: { [gymId | "none"]: { start, step, units } } }` (issue #852). */
function isValidMachineSteps(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(
    (gyms) =>
      typeof gyms === "object" &&
      gyms !== null &&
      !Array.isArray(gyms) &&
      Object.values(gyms).every(isMachineStep),
  );
}

function isValidIncrements(value: unknown): value is Record<string, Record<string, number>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  for (const [bucket, steps] of Object.entries(value)) {
    if (!DPR_EQUIPMENT_BUCKETS.has(bucket)) return false;
    if (typeof steps !== "object" || steps === null || Array.isArray(steps)) return false;
    for (const [unit, step] of Object.entries(steps)) {
      if (unit !== "lb" && unit !== "kg") return false;
      if (typeof step !== "number" || !Number.isFinite(step) || step <= 0) return false;
    }
  }
  return true;
}

/** The `users` columns a validated settings patch writes. */
export function toSettingsColumns(
  body: Partial<SettingsPayload>,
): Partial<typeof users.$inferInsert> {
  const patch: Partial<typeof users.$inferInsert> = {};
  if (body.units !== undefined) patch.units = body.units;
  if (body.defaultBarWeight !== undefined) {
    patch.defaultBarWeight = String(body.defaultBarWeight);
  }
  if (body.availablePlates !== undefined) {
    patch.availablePlates = body.availablePlates.map(String);
  }
  if (body.defaultRestSeconds !== undefined) patch.defaultRestSeconds = body.defaultRestSeconds;
  if (body.defaultSetCount !== undefined) patch.defaultSetCount = body.defaultSetCount;
  if (body.weekStart !== undefined) patch.weekStart = body.weekStart;
  if (body.weeklyWorkoutGoal !== undefined) patch.weeklyWorkoutGoal = body.weeklyWorkoutGoal;
  if (body.timeZone !== undefined) patch.timeZone = body.timeZone;
  if (body.colorScheme !== undefined) patch.colorScheme = body.colorScheme;
  if (body.accentColor !== undefined) patch.accentColor = body.accentColor;
  if (body.fontFamily !== undefined) patch.fontFamily = body.fontFamily;
  if (body.cardStyle !== undefined) patch.cardStyle = body.cardStyle;
  if (body.showPaceTracker !== undefined) patch.showPaceTracker = body.showPaceTracker;
  if (body.advancedFeatures !== undefined) patch.advancedFeatures = body.advancedFeatures;
  if (body.showRpe !== undefined) patch.showRpe = body.showRpe;
  if (body.showStrengthHints !== undefined) patch.showStrengthHints = body.showStrengthHints;
  if (body.showSetTypes !== undefined) patch.showSetTypes = body.showSetTypes;
  if (body.showRestStats !== undefined) patch.showRestStats = body.showRestStats;
  if (body.showSetTimer !== undefined) patch.showSetTimer = body.showSetTimer;
  if (body.showTempo !== undefined) patch.showTempo = body.showTempo;
  if (body.tempoCues !== undefined) patch.tempoCues = body.tempoCues;
  if (body.tempoCueStyle !== undefined) patch.tempoCueStyle = body.tempoCueStyle;
  if (body.tempoCountReps !== undefined) patch.tempoCountReps = body.tempoCountReps;
  if (body.showPartnerMode !== undefined) patch.showPartnerMode = body.showPartnerMode;
  if (body.showInjuryRules !== undefined) patch.showInjuryRules = body.showInjuryRules;
  if (body.showMuscleDetail !== undefined) patch.showMuscleDetail = body.showMuscleDetail;
  if (body.injuriesAffectPrp !== undefined) patch.injuriesAffectPrp = body.injuriesAffectPrp;
  if (body.showInjuryHints !== undefined) patch.showInjuryHints = body.showInjuryHints;
  if (body.pushRestTimer !== undefined) patch.pushRestTimer = body.pushRestTimer;
  if (body.pushWorkoutReminders !== undefined)
    patch.pushWorkoutReminders = body.pushWorkoutReminders;
  if (body.pushWhatsNew !== undefined) patch.pushWhatsNew = body.pushWhatsNew;
  if (body.pushWhatsNewEveryDeploy !== undefined)
    patch.pushWhatsNewEveryDeploy = body.pushWhatsNewEveryDeploy;
  if (body.pushNightBefore !== undefined) patch.pushNightBefore = body.pushNightBefore;
  if (body.nightBeforeTime !== undefined) patch.nightBeforeTime = body.nightBeforeTime;
  if (body.nightBeforePrp !== undefined) patch.nightBeforePrp = body.nightBeforePrp;
  if (body.autoEndWorkoutMinutes !== undefined) {
    patch.autoEndWorkoutMinutes = body.autoEndWorkoutMinutes;
  }
  if (body.sex !== undefined) patch.sex = body.sex;
  if (body.birthdate !== undefined) patch.birthdate = body.birthdate;
  if (body.heightCm !== undefined) {
    patch.heightCm = body.heightCm === null ? null : String(body.heightCm);
  }
  if (body.bodyweight !== undefined) {
    patch.bodyweight = body.bodyweight === null ? null : String(body.bodyweight);
  }
  if (body.dprEnabled !== undefined) patch.dprEnabled = body.dprEnabled;
  if (body.dprAggressiveness !== undefined) patch.dprAggressiveness = body.dprAggressiveness;
  if (body.dprExperience !== undefined) patch.dprExperience = body.dprExperience;
  if (body.dprEquipmentIncrements !== undefined) {
    patch.dprEquipmentIncrements = body.dprEquipmentIncrements;
  }
  if (body.dprDefaultRepLow !== undefined) patch.dprDefaultRepLow = body.dprDefaultRepLow;
  if (body.dprDefaultRepHigh !== undefined) patch.dprDefaultRepHigh = body.dprDefaultRepHigh;
  if (body.dprTierOverrides !== undefined) patch.dprTierOverrides = body.dprTierOverrides;
  if (body.dprRotation !== undefined) patch.dprRotation = body.dprRotation;
  if (body.machineSteps !== undefined) patch.machineSteps = body.machineSteps;
  if (body.dprPlateau !== undefined) patch.dprPlateau = body.dprPlateau;
  if (body.dprPromptDismissedAt !== undefined) {
    patch.dprPromptDismissedAt =
      body.dprPromptDismissedAt === null ? null : new Date(body.dprPromptDismissedAt);
  }
  if (body.onboardedAt !== undefined) {
    patch.onboardedAt = body.onboardedAt === null ? null : new Date(body.onboardedAt);
  }

  return patch;
}
