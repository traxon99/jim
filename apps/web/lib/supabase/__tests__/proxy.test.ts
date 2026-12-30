import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../env", () => ({ supabaseEnv: () => ({ url: "http://x.test", anonKey: "k" }) }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims: async () => ({ data: null }) } }),
}));

import { updateSession } from "../proxy";

describe("updateSession, signed out", () => {
  it("lets telemetry beacons through so the route can drop them with a 204 (#994)", async () => {
    const res = await updateSession(
      new NextRequest("http://localhost/api/telemetry", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("still answers 401 to other signed-out API calls", async () => {
    const res = await updateSession(
      new NextRequest("http://localhost/api/sync", { method: "POST" }),
    );
    expect(res.status).toBe(401);
  });
});
