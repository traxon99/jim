import type { CardioKind } from "../cardio/kind";

/** The cardio types Garmin can bring in (issue #966), in the order the settings list shows them. */
export const GARMIN_CARDIO_KINDS = [
  "run",
  "ride",
  "swim",
  "row",
  "elliptical",
  "stairs",
  "walk",
] as const satisfies readonly CardioKind[];
export type GarminCardioKind = (typeof GARMIN_CARDIO_KINDS)[number];

/** Walks are off until asked for: a band records many of them a day. */
export const DEFAULT_GARMIN_CARDIO: readonly GarminCardioKind[] = GARMIN_CARDIO_KINDS.filter(
  (kind) => kind !== "walk",
);

/** "gym" is other indoor training: it can carry a workout's heart rate but never shows by itself. */
export type GarminActivityKind = GarminCardioKind | "strength" | "gym";

export const GARMIN_KIND_LABELS: Record<GarminActivityKind, string> = {
  run: "Run",
  ride: "Ride",
  swim: "Swim",
  row: "Row",
  elliptical: "Elliptical",
  stairs: "Stairs",
  walk: "Walk",
  strength: "Strength",
  gym: "Gym",
};

export function isGarminCardioKind(value: unknown): value is GarminCardioKind {
  return GARMIN_CARDIO_KINDS.includes(value as GarminCardioKind);
}

// Garmin's Activity API 1.2.4, Appendix A. Water sports carry a _V2 suffix.
const KIND_BY_TYPE: Record<string, GarminActivityKind> = {
  RUNNING: "run",
  INDOOR_RUNNING: "run",
  OBSTACLE_RUN: "run",
  STREET_RUNNING: "run",
  TRACK_RUNNING: "run",
  TRAIL_RUNNING: "run",
  TREADMILL_RUNNING: "run",
  ULTRA_RUN: "run",
  VIRTUAL_RUN: "run",
  CYCLING: "ride",
  BMX: "ride",
  CYCLOCROSS: "ride",
  DOWNHILL_BIKING: "ride",
  E_BIKE_FITNESS: "ride",
  E_BIKE_MOUNTAIN: "ride",
  E_ENDURO_MTB: "ride",
  ENDURO_MTB: "ride",
  GRAVEL_CYCLING: "ride",
  INDOOR_CYCLING: "ride",
  MOUNTAIN_BIKING: "ride",
  RECUMBENT_CYCLING: "ride",
  ROAD_BIKING: "ride",
  TRACK_CYCLING: "ride",
  VIRTUAL_RIDE: "ride",
  HANDCYCLING: "ride",
  INDOOR_HANDCYCLING: "ride",
  SWIMMING: "swim",
  LAP_SWIMMING: "swim",
  OPEN_WATER_SWIMMING: "swim",
  INDOOR_ROWING: "row",
  ROWING: "row",
  ELLIPTICAL: "elliptical",
  STAIR_CLIMBING: "stairs",
  WALKING: "walk",
  CASUAL_WALKING: "walk",
  SPEED_WALKING: "walk",
  HIKING: "walk",
  RUCKING: "walk",
  STRENGTH_TRAINING: "strength",
  FITNESS_EQUIPMENT: "gym",
  INDOOR_CARDIO: "gym",
  HIIT: "gym",
  MOBILITY: "gym",
  PILATES: "gym",
  YOGA: "gym",
  BOXING: "gym",
  JUMP_ROPE: "gym",
  OTHER: "gym",
};

/** Jim's kind for a Garmin activity type, or null for one Jim has no use for (sailing, golf). */
export function garminActivityKind(type: string): GarminActivityKind | null {
  return KIND_BY_TYPE[type.toUpperCase().replace(/_V2$/, "")] ?? null;
}

/**
 * Garmin's brand rules: "Garmin [device model]" beside any of its data, or
 * just "Garmin" when the model isn't known.
 */
export function garminSource(deviceName: string | null | undefined): string {
  const name = deviceName?.trim();
  if (!name || name.toLowerCase() === "unknown") return "Garmin";
  return /^garmin\b/i.test(name) ? `Garmin${name.slice(6)}` : `Garmin ${name}`;
}

/** `device_id` on a bodyweight entry a Garmin scale made, which is how its source is known. */
export const GARMIN_DEVICE_ID = "garmin";
