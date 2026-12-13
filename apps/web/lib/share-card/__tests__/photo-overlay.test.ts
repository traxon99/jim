import { PhotoOverlaySvg, liftsPanelRect } from "@/components/share-card/photo-overlay-svg";
import {
  SHARE_CARD_DIMENSIONS,
  SHARE_CARD_SIZES,
  type ShareCardExercise,
  shareCardModel,
} from "@jim/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { coverCrop } from "../compose";

function exercises(count: number, prAt = 0): ShareCardExercise[] {
  return Array.from({ length: count }, (_, index) => ({
    name: index === 0 ? "Barbell Bench Press - Medium Grip With A Pause" : `Lift ${index}`,
    isWarmup: false,
    isCardio: false,
    sets: [
      {
        kind: "working",
        weight: 195,
        reps: 8,
        durationSeconds: null,
        distance: null,
        prKinds: index === prAt ? ["1rm"] : [],
      },
    ],
  }));
}

function model(count: number, prAt = 0) {
  return shareCardModel({
    kind: "workout",
    input: {
      name: "Push Day",
      startedAt: new Date(2026, 11, 13, 17, 0),
      endedAt: new Date(2026, 11, 13, 17, 52),
      units: "lb",
      routineColor: "amber",
      exercises: exercises(count, prAt),
      username: "dev",
      bodyweight: 180,
    },
  });
}

const svg = (
  overlay: "stats" | "lifts" | "sticker",
  size: "story" | "square",
  count = 4,
  prAt = 0,
) =>
  renderToStaticMarkup(
    createElement(PhotoOverlaySvg, { model: model(count, prAt), size, overlay }),
  );

describe("coverCrop", () => {
  it("trims a wide photo's sides to fill a story", () => {
    const crop = coverCrop({ width: 4000, height: 3000 }, { width: 1080, height: 1920 });
    expect(crop.height).toBe(3000);
    expect(crop.width).toBeCloseTo(1687.5);
    expect(crop.x).toBeCloseTo((4000 - 1687.5) / 2);
    expect(crop.y).toBe(0);
  });

  it("keeps more of a tall photo's top than its bottom", () => {
    const crop = coverCrop({ width: 3000, height: 4000 }, { width: 1080, height: 1080 });
    expect(crop.width).toBe(3000);
    expect(crop.height).toBe(3000);
    expect(crop.y).toBeGreaterThan(0);
    expect(crop.y).toBeLessThan(500);
  });

  it("gives nothing for an empty image", () => {
    expect(coverCrop({ width: 0, height: 0 }, { width: 1080, height: 1080 }).width).toBe(0);
  });
});

describe("PhotoOverlaySvg", () => {
  for (const size of SHARE_CARD_SIZES) {
    it(`draws no background behind any ${size} overlay`, () => {
      for (const overlay of ["stats", "lifts", "sticker"] as const) {
        const markup = svg(overlay, size);
        // Nothing covers the whole image: the photo (or transparency) shows through.
        const { width, height } = SHARE_CARD_DIMENSIONS[size];
        expect(markup).not.toContain(`width="${width}" height="${height}" fill`);
        expect(markup).toContain("Push Day");
        expect(markup).not.toContain("foreignObject");
      }
    });
  }

  it("names the record lift in a gold pill on Stats", () => {
    for (const overlay of ["stats", "sticker"] as const) {
      for (const size of SHARE_CARD_SIZES) {
        // The long name gives way; the set always shows.
        expect(svg(overlay, size)).toMatch(/Barbell[^<]*… 195 lb × 8/);
      }
    }
    expect(svg("stats", "story", 4, -1)).not.toContain("#fde68a");
  });

  it("cuts a long lift name on Lifts rather than running past the panel", () => {
    const markup = svg("lifts", "story");
    expect(markup).toContain("…");
    expect(markup).not.toContain("With A Pause");
  });

  it("keeps the Lifts panel on the image however many lifts there are", () => {
    for (const size of SHARE_CARD_SIZES) {
      for (const count of [1, 4, 9]) {
        const panel = liftsPanelRect(model(count), size);
        expect(panel.y).toBeGreaterThanOrEqual(0);
        expect(panel.y + panel.height).toBeLessThanOrEqual(SHARE_CARD_DIMENSIONS[size].height);
      }
    }
  });

  it("never puts bodyweight on a photo", () => {
    expect(svg("stats", "story")).not.toContain("Bodyweight");
  });
});
