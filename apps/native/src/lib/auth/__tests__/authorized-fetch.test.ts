import { describe, expect, it, vi } from "vitest";
import { type SessionSource, authorizedFetch } from "../authorized-fetch";

const session = { accessToken: "token-a", userId: "user-a" };

function setup(source: Partial<SessionSource> = {}) {
  const fetchMock = vi.fn(async () => new Response("{}"));
  const request = authorizedFetch(
    { session: async () => session, accountId: async () => "user-a", ...source },
    fetchMock as unknown as typeof fetch,
  );
  return { fetchMock, request };
}

describe("authorizedFetch", () => {
  it("adds the access token and keeps the request's own headers", async () => {
    const { fetchMock, request } = setup();
    await request("https://jim.test/api", { headers: { "x-jim-version": "1" } });
    expect(fetchMock).toHaveBeenCalledWith("https://jim.test/api", {
      headers: { "x-jim-version": "1", authorization: "Bearer token-a" },
      credentials: "omit",
    });
  });

  it.each<[string, Partial<SessionSource>]>([
    ["there is no session", { session: async () => null }],
    ["the session is another account's", { accountId: async () => "user-b" }],
    ["no account's data is on the phone", { accountId: async () => null }],
  ])("answers 401 without asking the server when %s", async (_, source) => {
    const { fetchMock, request } = setup(source);
    expect((await request("https://jim.test/api")).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws, like no signal, when the session can't be refreshed", async () => {
    const { request } = setup({
      session: async () => {
        throw new Error("offline");
      },
    });
    await expect(request("https://jim.test/api")).rejects.toThrow("offline");
  });
});
