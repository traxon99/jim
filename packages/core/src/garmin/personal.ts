// Garmin's personal API (issue #972) names the same measurements differently
// from its pushes. Each is rewritten as the push item it matches, so one set
// of parsers (payload.ts) checks both. Everything here is untrusted JSON.

type Json = Record<string, unknown>;

/** An item under the list key Garmin's pushes send it in. */
export interface GarminItem {
  list: string;
  item: Json;
}

function objects(value: unknown): Json[] {
  return Array.isArray(value)
    ? value.filter((item): item is Json => typeof item === "object" && item !== null)
    : [];
}

function object(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

/** `/activitylist-service/activities/search/activities`. */
export function personalActivities(body: unknown): GarminItem[] {
  return objects(body).map((activity) => ({
    list: "activities",
    item: {
      activityId: activity.activityId,
      activityType: object(activity.activityType).typeKey,
      startTimeInSeconds:
        typeof activity.beginTimestamp === "number" ? activity.beginTimestamp / 1000 : null,
      durationInSeconds: activity.duration,
      averageHeartRateInBeatsPerMinute: activity.averageHR,
      maxHeartRateInBeatsPerMinute: activity.maxHR,
      // Pushes give active calories; this API gives the total and the resting part.
      activeKilocalories:
        typeof activity.calories === "number"
          ? activity.calories -
            (typeof activity.bmrCalories === "number" ? activity.bmrCalories : 0)
          : null,
      distanceInMeters: activity.distance,
    },
  }));
}

/** `/sleep-service/sleep/dailySleepSummariesByDate`. */
export function personalSleeps(body: unknown): GarminItem[] {
  return objects(body).map((night) => ({
    list: "sleeps",
    item: {
      calendarDate: night.calendarDate,
      durationInSeconds: night.sleepTimeSeconds,
      deepSleepDurationInSeconds: night.deepSleepSeconds,
      lightSleepDurationInSeconds: night.lightSleepSeconds,
      remSleepInSeconds: night.remSleepSeconds,
      awakeDurationInSeconds: night.awakeSleepSeconds,
    },
  }));
}

/** `/hrv-service/hrv/daily/{from}/{to}`; no body at all when nothing was measured. */
export function personalHrv(body: unknown): GarminItem[] {
  return objects(object(body).hrvSummaries).map((item) => ({ list: "hrv", item }));
}

/** `/usersummary-service/v2/dailysummaries`: resting heart rate and Body Battery. */
export function personalDailies(body: unknown): GarminItem[] {
  return objects(object(body).data).flatMap(({ calendarDate, heartRate, bodyBattery }) => [
    {
      list: "dailies",
      item: { calendarDate, restingHeartRateInBeatsPerMinute: object(heartRate).restingValue },
    },
    {
      list: "stressDetails",
      item: { calendarDate, timeOffsetBodyBatteryValues: { 0: object(bodyBattery).maxValue } },
    },
  ]);
}

/** `/weight-service/weight/range/{from}/{to}?includeAll=true`. */
export function personalWeighIns(body: unknown): GarminItem[] {
  return objects(object(body).dailyWeightSummaries)
    .flatMap((day) => objects(day.allWeightMetrics))
    .flatMap(({ timestampGMT, weight }) =>
      typeof timestampGMT === "number" && typeof weight === "number"
        ? [
            {
              list: "bodyComps",
              item: {
                summaryId: `personal-${timestampGMT}`,
                measurementTimeInSeconds: timestampGMT / 1000,
                // Documented as kilograms, but Garmin's other weight endpoints
                // use grams, and no one weighs over 1,000 kg.
                weightInGrams: weight > 1000 ? weight : weight * 1000,
              },
            },
          ]
        : [],
    );
}
