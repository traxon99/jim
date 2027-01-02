import type { PersonalRecordEntry, SetWindowPr } from "@jim/core";
import { describe, expect, it } from "vitest";
import { recentRecordRows } from "../window-prs";

const NOW = new Date("2027-01-02T12:00:00Z");
const day = (offset: number) => new Date(NOW.getTime() - offset * 24 * 60 * 60 * 1000);

function windowPr(setId: string, exerciseId: string, daysAgo: number, days: 30 | 60 | 90 = 90) {
  const pr: SetWindowPr = {
    setId,
    exerciseId,
    days,
    kind: "1rm",
    value: 209,
    allTimeBest: 215,
    allTimeBestAt: day(140),
    achievedAt: day(daysAgo),
  };
  return [setId, pr] as const;
}

function entry(id: string, exerciseId: string, daysAgo: number): PersonalRecordEntry {
  return { id, exerciseId, kind: "1rm", value: 250, achievedAt: day(daysAgo) };
}

describe("recentRecordRows (#1038)", () => {
  it("mixes each lift's latest window PR into recent PRs, newest first", () => {
    const squat = entry("pr-squat", "squat", 2);
    const rows = recentRecordRows(
      [squat],
      [squat],
      new Map([windowPr("a", "row", 5), windowPr("b", "row", 1, 30), windowPr("c", "rdl", 3)]),
      NOW,
    );
    expect(rows.map((row) => [row.id, row.windowDays, row.allTimeBest])).toEqual([
      ["window-b", 30, 215],
      ["pr-squat", null, null],
      ["window-c", 90, 215],
    ]);
  });

  it("drops a window PR an all-time PR later covered, and old ones", () => {
    const later = entry("pr-row", "row", 1);
    const rows = recentRecordRows(
      [later],
      [later],
      new Map([windowPr("a", "row", 4), windowPr("b", "rdl", 45)]),
      NOW,
    );
    expect(rows.map((row) => row.id)).toEqual(["pr-row"]);
  });
});
