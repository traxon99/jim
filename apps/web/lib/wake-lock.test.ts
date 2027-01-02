import { expect, it, vi } from "vitest";
import { holdWakeLock } from "./wake-lock";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("asks for the lock again after the browser released it with the page hidden (#1040)", async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const locks: (EventTarget & { release: () => Promise<void> })[] = [];
  const request = vi.fn(async () => {
    const lock = Object.assign(new EventTarget(), { release: vi.fn(async () => {}) });
    locks.push(lock);
    return lock;
  });
  const stop = holdWakeLock({ wakeLock: { request } }, page as unknown as Document);
  await settle();
  // Still held: coming back asks for nothing.
  page.dispatchEvent(new Event("visibilitychange"));
  expect(request).toHaveBeenCalledTimes(1);

  locks[0]?.dispatchEvent(new Event("release"));
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(request).toHaveBeenCalledTimes(2);

  stop();
  expect(locks[1]?.release).toHaveBeenCalled();
  page.dispatchEvent(new Event("visibilitychange"));
  expect(request).toHaveBeenCalledTimes(2);
});
