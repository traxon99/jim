import { GARMIN_CARDIO_KINDS, isGarminCardioKind } from "@jim/core";

/** The Garmin page's switches as sent by the phone, or null when anything in them is off. */
export function parseGarminSettings(body: Record<string, unknown> | null) {
  if (!body) return null;
  const settings: {
    workoutHeartRate?: boolean;
    readiness?: boolean;
    bodyweight?: boolean;
    cardioKinds?: string[];
    claudeConsentAt?: Date | null;
  } = {};
  for (const [name, value] of Object.entries(body)) {
    if (name === "cardioKinds") {
      if (!Array.isArray(value) || !value.every(isGarminCardioKind)) return null;
      settings.cardioKinds = GARMIN_CARDIO_KINDS.filter((kind) => value.includes(kind));
    } else if (typeof value !== "boolean") {
      return null;
    } else if (name === "shareWithClaude") {
      settings.claudeConsentAt = value ? new Date() : null;
    } else if (name === "workoutHeartRate" || name === "readiness" || name === "bodyweight") {
      settings[name] = value;
    } else {
      return null;
    }
  }
  return Object.keys(settings).length > 0 ? settings : null;
}
