import { describe, expect, it } from "vitest";
import { exerciseHeading } from "../heading";

describe("exerciseHeading", () => {
  it("splits a catalog name into a short title and details", () => {
    expect(
      exerciseHeading({
        name: "Barbell Bench Press - Medium Grip",
        equipment: "barbell",
        primaryMuscles: ["chest"],
      }),
    ).toEqual({ title: "Bench Press", details: ["Barbell", "Medium grip", "Chest"] });
  });

  it("keeps the prefix when it isn't the equipment", () => {
    expect(
      exerciseHeading({ name: "Barbell Row", equipment: "cable", primaryMuscles: [] }).title,
    ).toBe("Barbell Row");
  });

  it("never empties the title", () => {
    expect(
      exerciseHeading({ name: "Kettlebell", equipment: "kettlebell", primaryMuscles: [] }).title,
    ).toBe("Kettlebell");
  });
});
