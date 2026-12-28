import { describe, expect, it } from "vitest";
import {
  COOP_CODE_ALPHABET,
  COOP_CODE_LENGTH,
  type CoopState,
  convertCoopWeight,
  coopCurrentLiftName,
  coopLiftKey,
  coopProgress,
  coopStatus,
  generateCoopCode,
  isCoopCheer,
  isFreshCoopEvent,
  normalizeCoopCode,
  parseCoopState,
} from "..";

const state: CoopState = {
  units: "lb",
  setsDone: 2,
  setsPlanned: 12,
  current: "bent-over-barbell-row",
  lastSetAt: "2026-12-28T21:30:00.000Z",
  restSeconds: 90,
  finished: false,
  lifts: [
    {
      key: "bent-over-barbell-row",
      name: "Bent Over Barbell Row",
      planned: 3,
      sets: [
        { weight: 95, reps: 10 },
        { weight: 95, reps: 12 },
      ],
    },
  ],
  prs: [
    {
      id: "s2",
      lift: "Bent Over Barbell Row",
      weight: 95,
      reps: 12,
      at: "2026-12-28T21:30:00.000Z",
    },
  ],
};

describe("coop codes", () => {
  it("makes codes from the unambiguous alphabet", () => {
    const code = generateCoopCode();
    expect(code).toHaveLength(COOP_CODE_LENGTH);
    for (const char of code) expect(COOP_CODE_ALPHABET).toContain(char);
  });

  it("maps every byte onto the alphabet", () => {
    const code = generateCoopCode((bytes) => bytes.fill(255));
    expect(code).toBe(COOP_CODE_ALPHABET[255 % COOP_CODE_ALPHABET.length]?.repeat(8));
  });

  it("normalizes typed codes and refuses the rest", () => {
    expect(normalizeCoopCode(" k7q4fabc ")).toBe("K7Q4FABC");
    expect(normalizeCoopCode("K7Q4FAB")).toBeNull();
    expect(normalizeCoopCode("K7Q4FAB0")).toBeNull();
    expect(normalizeCoopCode(42)).toBeNull();
  });
});

describe("parseCoopState", () => {
  it("keeps a well-formed state", () => {
    expect(parseCoopState(state)).toEqual(state);
  });

  it("refuses anything that isn't a state", () => {
    expect(parseCoopState(null)).toBeNull();
    expect(parseCoopState({ ...state, units: "stone" })).toBeNull();
    expect(parseCoopState({ ...state, setsDone: -1 })).toBeNull();
  });

  it("drops malformed lifts, sets and PRs and caps the lists", () => {
    const parsed = parseCoopState({
      ...state,
      lifts: [
        { key: "", name: "x", sets: [] },
        ...Array.from({ length: 40 }, (_, i) => ({
          key: `l${i}`,
          name: `Lift ${i}`,
          planned: 3,
          sets: [{ weight: "heavy", reps: 5 }],
        })),
      ],
      prs: [{ id: "a", lift: "Row", at: "not a date" }],
      restSeconds: "long",
    });
    expect(parsed?.lifts).toHaveLength(30);
    expect(parsed?.lifts[0]?.sets).toEqual([{ weight: null, reps: 5 }]);
    expect(parsed?.prs).toEqual([]);
    expect(parsed?.restSeconds).toBe(90);
  });
});

describe("reading a member's state", () => {
  const now = new Date("2026-12-28T21:30:40.000Z");
  const stateAt = "2026-12-28T21:30:35.000Z";

  it("rests through the rest after a set, then lifts", () => {
    expect(coopStatus(state, stateAt, now)).toBe("resting");
    expect(coopStatus(state, stateAt, new Date("2026-12-28T21:31:40.000Z"))).toBe("lifting");
  });

  it("reads a quiet phone as away, a finished one as done, none as waiting", () => {
    expect(coopStatus(state, stateAt, new Date("2026-12-28T21:40:00.000Z"))).toBe("away");
    expect(coopStatus({ ...state, finished: true }, stateAt, now)).toBe("done");
    expect(coopStatus(null, null, now)).toBe("waiting");
  });

  it("measures progress against the plan", () => {
    expect(coopProgress(state)).toBeCloseTo(2 / 12);
    expect(coopProgress({ ...state, setsPlanned: null })).toBe(1);
    expect(coopProgress({ ...state, finished: true })).toBe(1);
    expect(coopProgress(null)).toBe(0);
  });

  it("names the current lift", () => {
    expect(coopCurrentLiftName(state)).toBe("Bent Over Barbell Row");
    expect(coopCurrentLiftName({ ...state, current: null })).toBeNull();
  });

  it("matches lifts by slug, else by name", () => {
    expect(coopLiftKey({ slug: "face-pull", name: "Face Pull" })).toBe("face-pull");
    expect(coopLiftKey({ slug: null, name: " My Row " })).toBe("my row");
  });

  it("converts a friend's weight to the viewer's units", () => {
    expect(convertCoopWeight(100, "kg", "lb")).toBe(220.5);
    expect(convertCoopWeight(225, "lb", "kg")).toBe(102);
    expect(convertCoopWeight(95, "lb", "lb")).toBe(95);
    expect(convertCoopWeight(null, "lb", "kg")).toBeNull();
  });

  it("only drops in recent events", () => {
    expect(isFreshCoopEvent("2026-12-28T21:30:00.000Z", now)).toBe(true);
    expect(isFreshCoopEvent("2026-12-28T21:20:00.000Z", now)).toBe(false);
  });

  it("knows its cheers", () => {
    expect(isCoopCheer("👊")).toBe(true);
    expect(isCoopCheer("💩")).toBe(false);
  });
});
