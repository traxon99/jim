import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchFriendsHome = vi.fn();
const fetchFriends = vi.fn();
vi.mock("../client", () => ({
  fetchFriendsHome: () => fetchFriendsHome(),
  fetchFriends: () => fetchFriends(),
}));

const { getFriendsHome, refreshFriendsHome, refreshFriendsHomeIfStale, updateFriendsHome } =
  await import("../use-friends-home");
const { getFriendsLoad, refreshFriends, subscribeFriends } = await import("../use-friends");

const payload = {
  friends: { username: "jim", avatar: null, friends: [] },
  rings: [],
  workouts: [],
  posts: [],
  suggestions: [{ userId: "u1", username: "maya", avatar: null, reason: "", mutualCount: 1 }],
  activityUnread: true,
};

describe("Friends tab data (#954)", () => {
  beforeEach(() => {
    fetchFriendsHome.mockReset();
    vi.useRealTimers();
  });

  it("shares one request between callers that ask at once", async () => {
    let answer: (value: unknown) => void = () => {};
    fetchFriendsHome.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const first = refreshFriendsHome();
    const second = refreshFriendsHome();
    answer({ ok: true, value: payload });
    await Promise.all([first, second]);
    expect(fetchFriendsHome).toHaveBeenCalledTimes(1);
    expect(getFriendsHome()).toMatchObject({ status: "ready", activityUnread: true });
  });

  it("hands the friend list to every screen that shows it", async () => {
    const stop = subscribeFriends(() => {});
    fetchFriendsHome.mockResolvedValue({ ok: true, value: payload });
    await refreshFriendsHome();
    expect(getFriendsLoad()).toEqual({ status: "ready", ...payload.friends });
    stop();
  });

  it("skips a refresh while fresh, and makes one once stale", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchFriendsHome.mockResolvedValue({ ok: true, value: payload });
    await refreshFriendsHome();
    await refreshFriendsHomeIfStale();
    expect(fetchFriendsHome).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 16_000);
    await refreshFriendsHomeIfStale();
    expect(fetchFriendsHome).toHaveBeenCalledTimes(2);
  });

  it("keeps what's shown when a refresh fails, and applies local edits", async () => {
    fetchFriendsHome.mockResolvedValue({ ok: true, value: payload });
    await refreshFriendsHome();
    fetchFriendsHome.mockResolvedValue({ ok: false, error: "offline" });
    await refreshFriendsHome();
    expect(getFriendsHome()).toMatchObject({ status: "ready" });

    updateFriendsHome((current) => ({ ...current, activityUnread: false, suggestions: [] }));
    expect(getFriendsHome()).toMatchObject({ activityUnread: false, suggestions: [] });
  });

  it("starts a fresh request when asked, and drops the older answer if it lands last", async () => {
    const answers: ((value: unknown) => void)[] = [];
    fetchFriendsHome.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    const older = refreshFriendsHome();
    const newer = refreshFriendsHome({ fresh: true });
    expect(fetchFriendsHome).toHaveBeenCalledTimes(2);
    answers[1]?.({ ok: true, value: { ...payload, activityUnread: false } });
    await newer;
    answers[0]?.({ ok: true, value: { ...payload, activityUnread: true } });
    await older;
    expect(getFriendsHome()).toMatchObject({ activityUnread: false });
  });

  it("doesn't overwrite a friend list refreshed after its request went out", async () => {
    const stop = subscribeFriends(() => {});
    let answer: (value: unknown) => void = () => {};
    fetchFriendsHome.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const pending = refreshFriendsHome({ fresh: true });
    const accepted = {
      username: "jim",
      avatar: null,
      friends: [
        {
          userId: "u1",
          username: "maya",
          avatar: null,
          status: "accepted",
          direction: "outgoing",
          since: "2026-12-15T00:00:00.000Z",
        },
      ],
    };
    fetchFriends.mockResolvedValue({ ok: true, value: accepted });
    await refreshFriends();
    answer({ ok: true, value: payload });
    await pending;
    expect(getFriendsLoad()).toEqual({ status: "ready", ...accepted });
    stop();
  });
});
