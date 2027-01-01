import { describe, expect, it } from "vitest";
import { smoothBand, smoothPath } from "../smooth-path";

/** Every number in a path, as [x, y] pairs. */
function coords(d: string): [number, number][] {
  const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const out: [number, number][] = [];
  for (let i = 0; i < nums.length; i += 2) out.push([nums[i] ?? 0, nums[i + 1] ?? 0]);
  return out;
}

describe("smoothPath", () => {
  it("is empty with no points and a move with one", () => {
    expect(smoothPath([])).toBe("");
    expect(smoothPath([[1, 2]])).toBe("M1.0,2.0");
  });

  it("draws a straight line between two points", () => {
    expect(
      smoothPath([
        [0, 0],
        [10, 5],
      ]),
    ).toBe("M0.0,0.0 L10.0,5.0");
  });

  it("passes through every point as a cubic curve", () => {
    const points = [
      [0, 10],
      [10, 0],
      [20, 8],
      [30, 4],
    ] as const;
    const d = smoothPath(points);
    expect(d.startsWith("M0.0,10.0 C")).toBe(true);
    expect(d.match(/C/g)).toHaveLength(3);
    for (const [x, y] of points.slice(1)) expect(d).toContain(` ${x.toFixed(1)},${y.toFixed(1)}`);
  });

  it("never overshoots: control points stay inside the data's range", () => {
    const points = [
      [0, 50],
      [8, 20],
      [13, 60],
      [30, 58],
      [31, 10],
      [45, 40],
    ] as const;
    const ys = coords(smoothPath(points)).map(([, y]) => y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...ys)).toBeLessThanOrEqual(60);
  });

  it("is flat at a peak, so the peak is the highest point drawn", () => {
    const d = smoothPath([
      [0, 10],
      [10, 0],
      [20, 10],
    ]);
    // The controls either side of the peak share its y.
    expect(d).toContain("C3.3,6.7 6.7,0.0 10.0,0.0 C13.3,0.0");
  });
});

describe("smoothBand", () => {
  it("closes the upper line back along the lower one", () => {
    const d = smoothBand(
      [
        [0, 0],
        [10, 2],
        [20, 1],
      ],
      [
        [0, 5],
        [10, 7],
        [20, 6],
      ],
    );
    expect(d.startsWith("M0.0,0.0")).toBe(true);
    expect(d).toContain("L20.0,6.0");
    expect(d.trim().endsWith("0.0,5.0 Z")).toBe(true);
  });
});
