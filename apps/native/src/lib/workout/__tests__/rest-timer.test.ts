import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type RestTimerPorts, createRestTimer } from "../rest-timer";

const NOW = new Date("2026-06-01T10:00:00Z");
const inSeconds = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

function setup(saved: { sessionId: string; endsAt: string } | null = null) {
  const alert: { at: Date | null } = { at: null };
  const ports: RestTimerPorts = {
    load: async () => saved,
    save: vi.fn(async () => {}),
    schedule: vi.fn(async (endsAt: Date) => {
      alert.at = endsAt;
    }),
    cancel: vi.fn(async () => {
      alert.at = null;
    }),
  };
  return { alert, ports, timer: createRestTimer(ports) };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("rest timer", () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it("schedules the alert for when the rest ends, and moves it with a new rest", async () => {
    const { timer, alert } = setup();
    timer.start("s1", 90);
    await settle();
    expect(timer.get()).toEqual({ sessionId: "s1", endsAt: inSeconds(90) });
    expect(alert.at).toEqual(inSeconds(90));
    timer.start("s1", 120);
    await settle();
    expect(alert.at).toEqual(inSeconds(120));
  });

  it("moves the alert by 15 seconds, and ends a rest with less than that left", async () => {
    const { timer, alert } = setup();
    timer.start("s1", 20);
    timer.adjust(15);
    await settle();
    expect(alert.at).toEqual(inSeconds(35));
    timer.adjust(-15);
    timer.adjust(-15);
    timer.adjust(-15);
    await settle();
    expect(timer.get()).toBeNull();
    expect(alert.at).toBeNull();
  });

  it("leaves no alert behind when Skip follows straight after a set", async () => {
    const { timer, alert, ports } = setup();
    timer.start("s1", 90);
    timer.skip();
    await settle();
    expect(alert.at).toBeNull();
    expect(ports.save).toHaveBeenLastCalledWith(null);
  });

  it("carries on after a relaunch, unless the rest is already over", async () => {
    const running = setup({ sessionId: "s1", endsAt: inSeconds(30).toISOString() });
    const over = setup({ sessionId: "s1", endsAt: inSeconds(-30).toISOString() });
    await settle();
    expect(running.timer.get()).toEqual({ sessionId: "s1", endsAt: inSeconds(30) });
    expect(over.timer.get()).toBeNull();
  });

  it("keeps working after an alert can't be scheduled", async () => {
    const { timer, ports, alert } = setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(ports.schedule).mockRejectedValueOnce(new Error("denied"));
    timer.start("s1", 90);
    await settle();
    timer.start("s1", 60);
    await settle();
    expect(alert.at).toEqual(inSeconds(60));
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});
