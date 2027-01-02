import { describe, expect, it } from "vitest";
import { type CardioRecordSet, cardioRecordsBeatenBy } from "../record-book";
import {
  cardioSplitRows,
  cardioStatsLine,
  formatCardioTotal,
  summarizeCardioWorkout,
} from "../workout";

const set = (distance: number | string | null, durationSeconds: number | null) => ({
  distance,
  durationSeconds,
});

describe("summarizeCardioWorkout", () => {
  it("leads a ride with its distance, then time and speed", () => {
    const summary = summarizeCardioWorkout(
      [
        { kind: "ride", sets: [set("18.6000", 4100)] },
        { kind: "ride", sets: [set(8, 1500)] },
      ],
      "mi",
    );
    expect(summary?.hero).toEqual({ label: "Distance", value: "26.6", unit: "mi" });
    expect(summary?.stats).toEqual([
      { label: "Time", value: "1:33:20" },
      { label: "Avg speed", value: "17.1", unit: "mph" },
    ]);
    expect(summary && cardioStatsLine(summary)).toBe("26.6 mi · 1:33:20 · 17.1 mph");
  });

  it("keeps a row in meters", () => {
    const summary = summarizeCardioWorkout([{ kind: "row", sets: [set(2, 480)] }], "km");
    expect(summary?.hero).toMatchObject({ value: "2,000", unit: "m" });
  });

  it("gives a mix its rounds and no pace, in the sport it was mostly", () => {
    const summary = summarizeCardioWorkout(
      [
        { kind: "run", sets: [set(3.4, 1800)] },
        { kind: "boxing", sets: [set(null, 180), set(null, 180)] },
      ],
      "mi",
    );
    expect(summary?.kind).toBe("run");
    expect(summary?.hero.value).toBe("3.4");
    expect(summary?.stats).toEqual([
      { label: "Time", value: "36:00" },
      { label: "Boxing", value: "2", unit: "rounds" },
    ]);
  });

  it("leads with rounds or time when there's no distance", () => {
    expect(
      summarizeCardioWorkout([{ kind: "boxing", sets: [set(null, 180)] }], "mi")?.hero,
    ).toEqual({ label: "Boxing", value: "1", unit: "round" });
    expect(
      summarizeCardioWorkout([{ kind: "stairs", sets: [set(null, 1500)] }], "mi")?.hero,
    ).toEqual({ label: "Time", value: "25:00" });
  });

  it("leaves time without a distance out of the pace", () => {
    const summary = summarizeCardioWorkout(
      [{ kind: "run", sets: [set(1, 480), set(null, 600)] }],
      "mi",
    );
    expect(summary?.stats.at(-1)).toMatchObject({ label: "Avg pace", value: "8:00" });
  });

  it("leaves warm-up sets out", () => {
    const sets = [
      { ...set(0.5, 400), kind: "warmup" },
      { ...set(3, 1500), kind: "working" },
    ];
    expect(summarizeCardioWorkout([{ kind: "run", sets }], "mi")?.distance).toBe(3);
    expect(formatCardioTotal(sets, "run", "mi")).toBe("3 mi · 25:00");
    expect(summarizeCardioWorkout([{ kind: "run", sets: sets.slice(0, 1) }], "mi")).toBeNull();
  });

  it("is null with nothing logged", () => {
    expect(summarizeCardioWorkout([{ kind: "run", sets: [] }], "mi")).toBeNull();
  });
});

describe("formatCardioTotal", () => {
  it("adds an exercise's sets up", () => {
    expect(formatCardioTotal([set(1, 480), set(1, 500)], "run", "mi")).toBe("2 mi · 16:20");
    expect(formatCardioTotal([set(null, 180), set(null, 180)], "boxing", "mi")).toBe(
      "2 rounds · 6:00",
    );
  });
});

describe("cardioSplitRows", () => {
  const run = { distance: "2.4000", durationSeconds: 1280, splitSeconds: [540, 530] };
  it("rows each mile and the leftover, marking the fastest full one", () => {
    const rows = cardioSplitRows(run, "run", "mi");
    expect(rows.map((row) => [row.label, row.value, row.fastest])).toEqual([
      ["1", "9:00", false],
      ["2", "8:50", true],
      ["0.4", "8:45", false],
    ]);
    expect(rows[2]?.share).toBe(1);
  });

  it("drops splits an edit made wrong", () => {
    expect(cardioSplitRows({ ...run, distance: 5 }, "run", "mi")).toEqual([]);
    expect(cardioSplitRows({ ...run, durationSeconds: 900 }, "run", "mi")).toEqual([]);
    expect(cardioSplitRows({ ...run, splitSeconds: null }, "run", "mi")).toEqual([]);
  });
});

describe("cardioRecordsBeatenBy", () => {
  const ride = (group: string, day: number, distance: number): CardioRecordSet => ({
    id: `${group}-${day}`,
    groupId: group,
    completedAt: new Date(2026, 0, day),
    distance,
    durationSeconds: distance * 240,
  });
  it("reads as it stood that day, not after later workouts", () => {
    const sets = [ride("a", 1, 14.2), ride("b", 5, 18.6), ride("c", 9, 25)];
    const [record] = cardioRecordsBeatenBy(sets, (s) => s.groupId === "b", "ride", "km", true);
    expect(record).toEqual({ id: "distance", value: 18_600, previous: 14_200 });
  });
});
