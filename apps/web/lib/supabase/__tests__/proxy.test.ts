import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => ({ data: null, error: null }) },
  }),
}));
vi.mock("../env", () => ({ supabaseEnv: () => ({ url: "http://x.test", anonKey: "k" }) }));

import { updateSession } from "../proxy";

const signedOut = (path: string) =>
  updateSession(new NextRequest(`https://jim.test${path}`, { method: "POST" }));

describe("updateSession, signed out", () => {
  it("lets telemetry through to its route, which drops it with a 204 (#994)", async () => {
    const res = await signedOut("/api/telemetry");
    expect(res.status).toBe(200);
  });

  it("still answers other API paths with a 401", async () => {
    const res = await signedOut("/api/sync/push");
    expect(res.status).toBe(401);
  });
});
