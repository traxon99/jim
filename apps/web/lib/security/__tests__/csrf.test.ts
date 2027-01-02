import { isCrossOriginMutation } from "@/lib/security/csrf";
import { describe, expect, it } from "vitest";

const base = {
  method: "POST",
  pathname: "/api/sync/push",
  origin: "https://jim.app",
  requestOrigin: "https://jim.app",
};

describe("isCrossOriginMutation", () => {
  it("allows same-origin mutations", () => {
    expect(isCrossOriginMutation(base)).toBe(false);
  });

  it("blocks mutations from another origin", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(isCrossOriginMutation({ ...base, method, origin: "https://evil.example" })).toBe(true);
    }
    expect(isCrossOriginMutation({ ...base, origin: "null" })).toBe(true);
    expect(isCrossOriginMutation({ ...base, origin: "http://jim.app" })).toBe(true);
  });

  it("allows requests with no Origin header", () => {
    expect(isCrossOriginMutation({ ...base, origin: null })).toBe(false);
  });

  it("never blocks safe methods", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(isCrossOriginMutation({ ...base, method, origin: "https://evil.example" })).toBe(
        false,
      );
    }
  });

  it("ignores non-API paths", () => {
    expect(
      isCrossOriginMutation({ ...base, pathname: "/login", origin: "https://evil.example" }),
    ).toBe(false);
  });

  it("exempts Garmin's webhook but not the rest of its routes (#966)", () => {
    const origin = "https://apis.garmin.com";
    expect(isCrossOriginMutation({ ...base, pathname: "/api/garmin/webhook/secret", origin })).toBe(
      false,
    );
    expect(isCrossOriginMutation({ ...base, pathname: "/api/garmin/connection", origin })).toBe(
      true,
    );
  });

  it("exempts the QStash callbacks", () => {
    for (const pathname of [
      "/api/push/rest-timer/fire",
      "/api/push/workout-idle/fire",
      "/api/push/night-before/fire",
    ]) {
      expect(
        isCrossOriginMutation({ ...base, pathname, origin: "https://qstash.upstash.io" }),
      ).toBe(false);
    }
  });
});
