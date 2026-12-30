import {
  type SessionSetTableSizes,
  UNLOG_GRACE_MS,
  canUnlogSet,
  carriableWeight,
  lastTimeLine,
  parseSetDraftNumber,
  parseSetDraftRpe,
  sessionSetTableSizes,
  setDraftProblem,
  unloggedSetDraft,
} from "@/components/workout/session-set-ui";
import { describe, expect, it } from "vitest";

const TABLE_KEYS: (keyof SessionSetTableSizes)[] = [
  "headerRow",
  "headerCell",
  "indexCell",
  "cell",
  "actionCell",
];

describe("sessionSetTableSizes (#556)", () => {
  it("includes every class SessionSetTable reads", () => {
    for (const large of [false, true]) {
      const sizes = sessionSetTableSizes(large);
      for (const key of TABLE_KEYS) {
        expect(typeof sizes[key]).toBe("string");
        expect(sizes[key].length).toBeGreaterThan(0);
      }
    }
  });

  it("uses larger title typography in focus view", () => {
    expect(sessionSetTableSizes(true).title).toContain("text-2xl");
    expect(sessionSetTableSizes(false).title).toContain("text-lg");
  });
});

describe("parseSetDraftNumber", () => {
  it("treats blank as null", () => {
    expect(parseSetDraftNumber("")).toBeNull();
    expect(parseSetDraftNumber("   ")).toBeNull();
  });

  it("parses finite numbers", () => {
    expect(parseSetDraftNumber("135.5")).toBe(135.5);
  });

  it("rejects non-numeric input", () => {
    expect(parseSetDraftNumber("abc")).toBeNull();
  });
});

describe("parseSetDraftRpe", () => {
  it("clamps RPE to the allowed range", () => {
    expect(parseSetDraftRpe("11")).toBe(10);
    expect(parseSetDraftRpe("6.2")).toBe(6.2);
  });
});

describe("unlogging a set (issue #645)", () => {
  it("ignores a ✓ tap within the grace period after logging", () => {
    const loggedAt = new Date("2026-11-19T10:00:00Z");
    expect(canUnlogSet(loggedAt, new Date(loggedAt.getTime() + 200))).toBe(false);
    expect(canUnlogSet(loggedAt, new Date(loggedAt.getTime() + UNLOG_GRACE_MS))).toBe(true);
  });

  it("puts the logged values back in the row, formatted like a logged set", () => {
    expect(unloggedSetDraft({ weight: "102.50", reps: 8, rpe: "8.0", kind: "failure" })).toEqual({
      weight: "102.5",
      reps: "8",
      rpe: "8",
      kind: "failure",
      calibration: false,
    });
    expect(unloggedSetDraft({ weight: null, reps: null, rpe: null, kind: "warmup" })).toEqual({
      weight: "",
      reps: "",
      rpe: "",
      kind: "warmup",
      calibration: false,
    });
  });

  it("keeps a calibration set's flag on its row (issue #912)", () => {
    expect(
      unloggedSetDraft({ weight: "185", reps: 4, rpe: "9", kind: "working", calibration: true })
        .calibration,
    ).toBe(true);
  });

  it("brings an old drop set back as a working set", () => {
    expect(unloggedSetDraft({ weight: "50", reps: 10, rpe: null, kind: "drop" }).kind).toBe(
      "working",
    );
  });
});

describe("lastTimeLine (#854)", () => {
  it("lists reps once when the weight held", () => {
    expect(
      lastTimeLine([
        { weight: 187.5, reps: 8 },
        { weight: 187.5, reps: 8 },
        { weight: 187.5, reps: 7 },
      ]),
    ).toBe("187.5 × 8, 8, 7");
  });
  it("pairs each set when the weight changed", () => {
    expect(
      lastTimeLine([
        { weight: 185, reps: 8 },
        { weight: 190, reps: 7 },
      ]),
    ).toBe("185 × 8, 190 × 7");
  });
  it("is null with no sets", () => {
    expect(lastTimeLine([])).toBeNull();
    expect(lastTimeLine([{ weight: null, reps: null }])).toBeNull();
  });
});

describe("setDraftProblem (issue #985)", () => {
  const blank = { weight: "", reps: "", rpe: "" };
  const lift = { requiresWeight: true };

  it("lets a valid row log", () => {
    expect(
      setDraftProblem({ weight: "135", reps: "5", rpe: "8" }, { weight: 135, reps: 5 }, lift),
    ).toBeNull();
  });

  it("asks for a weight on a weighted lift with nothing typed or suggested", () => {
    expect(setDraftProblem({ ...blank, reps: "5" }, { weight: null, reps: 5 }, lift)).toEqual({
      field: "weight",
      message: "Enter a weight.",
    });
  });

  it("lets a bodyweight lift log without a weight", () => {
    expect(
      setDraftProblem(
        { ...blank, reps: "10" },
        { weight: null, reps: 10 },
        { requiresWeight: false },
      ),
    ).toBeNull();
  });

  it("refuses a weight that isn't a number instead of saving it blank", () => {
    expect(
      setDraftProblem({ ...blank, weight: "abc" }, { weight: null, reps: 5 }, lift)?.message,
    ).toBe("Weight must be a number.");
  });

  it("refuses negative weight and reps inline", () => {
    expect(setDraftProblem({ ...blank, weight: "-50" }, { weight: -50, reps: 5 }, lift)).toEqual({
      field: "weight",
      message: "Weight can't be negative.",
    });
    expect(setDraftProblem({ ...blank, reps: "-3" }, { weight: 100, reps: -3 }, lift)?.field).toBe(
      "reps",
    );
  });

  it("refuses an RPE out of range instead of clamping it", () => {
    expect(
      setDraftProblem({ weight: "100", reps: "5", rpe: "99" }, { weight: 100, reps: 5 }, lift),
    ).toEqual({ field: "rpe", message: "RPE goes from 5 to 10." });
  });

  it("refuses a weight the server can't store", () => {
    expect(
      setDraftProblem({ ...blank, weight: "100000" }, { weight: 100000, reps: 5 }, lift)?.field,
    ).toBe("weight");
  });
});

describe("carriableWeight (issue #985)", () => {
  it("carries a typed number down, but not a negative or a non-number", () => {
    expect(carriableWeight("135")).toBe("135");
    expect(carriableWeight("-50")).toBe("");
    expect(carriableWeight("abc")).toBe("");
  });
});
