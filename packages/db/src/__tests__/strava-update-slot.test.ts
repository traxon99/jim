import { describe, expect, it } from "vitest";
import { STRAVA_UPDATE_WINDOW_SECONDS, stravaUpdateSlot } from "../strava";

describe("stravaUpdateSlot (#882)", () => {
  it("folds edits in one window into one job that runs after the window", () => {
    const start = 1_800_000_000 * 1000 - (1_800_000_000 % STRAVA_UPDATE_WINDOW_SECONDS) * 1000;
    const first = stravaUpdateSlot("s1", start + 1000);
    const later = stravaUpdateSlot("s1", start + 100_000);
    expect(later).toEqual(first);
    expect(first.notBefore).toBeGreaterThan((start + 100_000) / 1000);
    expect(stravaUpdateSlot("s1", start + STRAVA_UPDATE_WINDOW_SECONDS * 1000)).not.toEqual(first);
    expect(stravaUpdateSlot("s2", start + 1000).deduplicationId).not.toBe(first.deduplicationId);
  });
});
