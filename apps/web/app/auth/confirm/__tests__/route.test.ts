import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyOtp = vi.fn();
const exchangeCodeForSession = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp, exchangeCodeForSession } }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { GET } = await import("../route");

async function landing(query: string): Promise<string> {
  try {
    await GET(new NextRequest(`https://jim.example/auth/confirm?${query}`));
  } catch (error) {
    return (error as Error).message.replace("REDIRECT ", "");
  }
  throw new Error("expected a redirect");
}

describe("GET /auth/confirm", () => {
  beforeEach(() => {
    verifyOtp.mockReset().mockResolvedValue({ error: null });
    exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
  });

  it("verifies a recovery token hash and carries on to the reset form", async () => {
    expect(await landing("token_hash=abc&type=recovery&next=/reset-password")).toBe(
      "/reset-password",
    );
    expect(verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "abc" });
  });

  it("exchanges a PKCE code from Supabase's default template (#995)", async () => {
    expect(await landing("code=xyz&next=/reset-password")).toBe("/reset-password");
    expect(exchangeCodeForSession).toHaveBeenCalledWith("xyz");
  });

  it("sends a failed code exchange to the error page", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: new Error("expired") });
    expect(await landing("code=xyz&next=/reset-password")).toBe("/auth/auth-code-error");
  });

  it("sends a link with neither to the error page", async () => {
    expect(await landing("next=/reset-password")).toBe("/auth/auth-code-error");
  });
});
