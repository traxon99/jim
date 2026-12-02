import { signSchedulerRequest } from "@jim/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { schedulerConfigured, verifyScheduledRequest } from "..";

vi.mock("@upstash/qstash", () => ({
  Client: class {},
  Receiver: class {
    async verify() {
      return true;
    }
  },
}));

const FIRE_URL = "https://jim.example.com/api/push/rest-timer/fire";
const body = JSON.stringify({ userId: "u", endsAt: "2026-01-01T00:00:00.000Z" });

function request(headers: Record<string, string>) {
  // The worker reaches the app over the compose network, not the public origin.
  return new Request("http://web:3000/api/push/rest-timer/fire", {
    method: "POST",
    headers,
    body,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyScheduledRequest (#897)", () => {
  it("accepts the self-hosted worker's signature over the path", async () => {
    vi.stubEnv("JIM_SCHEDULER_SECRET", "s");
    const signature = signSchedulerRequest("s", "/api/push/rest-timer/fire", body);
    expect(
      await verifyScheduledRequest(
        request({ "x-jim-scheduler-signature": signature }),
        body,
        FIRE_URL,
      ),
    ).toBeNull();
  });

  it("refuses a worker signature made with another secret", async () => {
    vi.stubEnv("JIM_SCHEDULER_SECRET", "s");
    const signature = signSchedulerRequest("other", "/api/push/rest-timer/fire", body);
    const rejected = await verifyScheduledRequest(
      request({ "x-jim-scheduler-signature": signature }),
      body,
      FIRE_URL,
    );
    expect(rejected?.status).toBe(401);
  });

  it("503s when neither scheduler is configured, as before", async () => {
    vi.stubEnv("JIM_SCHEDULER_SECRET", "");
    vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", "");
    const rejected = await verifyScheduledRequest(request({}), body, FIRE_URL);
    expect(rejected?.status).toBe(503);
  });

  it("still checks QStash's signature when QStash delivers", async () => {
    vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", "c");
    vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", "n");
    expect((await verifyScheduledRequest(request({}), body, FIRE_URL))?.status).toBe(401);
    expect(
      await verifyScheduledRequest(request({ "upstash-signature": "sig" }), body, FIRE_URL),
    ).toBeNull();
  });

  it("prefers QStash when its token is set", () => {
    vi.stubEnv("QSTASH_TOKEN", "");
    vi.stubEnv("JIM_SCHEDULER_SECRET", "");
    expect(schedulerConfigured()).toBe(false);
    vi.stubEnv("JIM_SCHEDULER_SECRET", "s");
    expect(schedulerConfigured()).toBe(true);
  });
});
