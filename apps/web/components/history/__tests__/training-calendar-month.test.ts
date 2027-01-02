import { describe, expect, it } from "vitest";
import {
  SICK_DAY_CLASS,
  dayAriaLabel,
  dayFillClass,
  weekBandClass,
  weekGroupLabel,
} from "../training-calendar-month";

const date = new Date(2026, 2, 4);

describe("dayAriaLabel", () => {
  it("names just the date for an untrained, unselected day", () => {
    expect(dayAriaLabel(date, 0, false)).toMatch(/Mar/);
    expect(dayAriaLabel(date, 0, false)).not.toMatch(/workout|selected/);
  });

  it("adds the workout count, pluralised", () => {
    expect(dayAriaLabel(date, 1, false)).toMatch(/, 1 workout$/);
    expect(dayAriaLabel(date, 2, false)).toMatch(/, 2 workouts$/);
  });

  it("says selected last", () => {
    expect(dayAriaLabel(date, 2, true)).toMatch(/, 2 workouts, selected$/);
    expect(dayAriaLabel(date, 0, true)).toMatch(/, selected$/);
  });
});

describe("dayFillClass", () => {
  it("keeps the sick outline on a trained day (issue #781)", () => {
    expect(dayFillClass("bg-accent", true)).toBe(`bg-accent ${SICK_DAY_CLASS}`);
    // The portal's pain tint layers the same way.
    expect(dayFillClass("bg-red-300", true)).toBe(`bg-red-300 ${SICK_DAY_CLASS}`);
  });

  it("shows the outline alone on an untrained sick day, and nothing extra otherwise", () => {
    expect(dayFillClass("", true)).toBe(SICK_DAY_CLASS);
    expect(dayFillClass("bg-accent", false)).toBe("bg-accent");
  });

  it("names both the workout and the sick day for a screen reader", () => {
    expect(dayAriaLabel(date, 1, false, true)).toMatch(/, 1 workout, sick day$/);
  });
});

describe("weekBandClass (issue #950)", () => {
  it("draws no band for a missed or untracked week", () => {
    expect(weekBandClass("missed", false, false)).toBe("");
    expect(weekBandClass(undefined, true, true)).toBe("");
  });

  it("rounds a lone sealed week at both ends", () => {
    const band = weekBandClass("sealed", false, false);
    expect(band).toContain("rounded-t-");
    expect(band).toContain("rounded-b-");
  });

  it("squares the edges where sealed weeks meet, so a streak is one shape", () => {
    const band = weekBandClass("sealed", true, true);
    expect(band).not.toContain("rounded");
    expect(band).toContain("top-0 ");
    expect(band).toContain("bottom-0");
  });

  it("hugs the day discs: disc-high, on their centre line, ends at the disc radius (#952)", () => {
    const lone = weekBandClass("sealed", false, false);
    expect(lone).toContain("top-(--day-gap)");
    expect(lone).toContain("bottom-(--day-gap)");
    expect(lone).toContain("rounded-t-(--day-radius)");
    expect(lone).toContain("rounded-b-(--day-radius)");
    const open = weekBandClass("open", false, false);
    expect(open).toContain("inset-y-(--day-gap)");
    expect(open).toContain("rounded-full");
  });

  it("outlines the open week dashed", () => {
    expect(weekBandClass("open", true, false)).toContain("border-dashed");
  });
});

describe("calendar labels for a screen reader (issue #950)", () => {
  it("names a PR day alongside its sick day", () => {
    expect(dayAriaLabel(date, 1, false, true, true)).toMatch(/, 1 workout, PR, sick day$/);
    // The ring's color alone says which sport (#1040).
    expect(dayAriaLabel(date, 1, false, false, false, "run")).toMatch(/, 1 workout, run$/);
  });

  it("names a met week and the open week's progress", () => {
    expect(weekGroupLabel({ seal: "sealed", count: 4, needed: 3 })).toBe("Week target met");
    expect(weekGroupLabel({ seal: "open", count: 1, needed: 3 })).toBe("1 of 3 this week");
    expect(weekGroupLabel({ seal: "missed", count: 1, needed: 3 })).toBeUndefined();
  });
});
