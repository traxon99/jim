import { describe, expect, it } from "vitest";
import { resolveSettingsOrigin } from "../origin";

describe("resolveSettingsOrigin", () => {
  it("uses the entry link's from", () => {
    expect(resolveSettingsOrigin("profile", "friends")).toBe("profile");
    expect(resolveSettingsOrigin("friends", "profile")).toBe("friends");
  });

  it("remembers the origin when a sub-screen links back without from", () => {
    expect(resolveSettingsOrigin(undefined, "profile")).toBe("profile");
  });

  it("falls back to Friends for unknown or missing values", () => {
    expect(resolveSettingsOrigin(undefined, null)).toBe("friends");
    expect(resolveSettingsOrigin("https://evil.test", "nope")).toBe("friends");
    expect(resolveSettingsOrigin(["profile"], null)).toBe("friends");
  });
});
