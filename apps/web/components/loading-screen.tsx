"use client";

import { startBootGate } from "@/lib/boot/gate";
import { useBootReady } from "@/lib/boot/use-boot-ready";
import { useEffect, useState } from "react";

/** Matches the exit transition in globals.css (.loading-screen[data-loaded]). */
const COLD_EXIT_MS = 400;
const WARM_EXIT_MS = 200;

/**
 * The boot splash. Server-rendered, so it's on screen for the very first
 * paint, on the same blank system-theme background as iOS's launch image
 * (lib/pwa/splash-mark.tsx), so the handoff is invisible.
 *
 * On a cold open (first load of a session, lib/boot/cold-open.ts) it draws
 * the wordmark: the "J" rises in, then "im" slides out from behind it while
 * the word eases to center. Warm reloads just breathe the "J", then fade.
 *
 * Either way it lifts the moment the boot gate (lib/boot/gate.ts) says the
 * app has loaded and settled, wherever the animation has got to: the intro
 * plays while Jim loads, never in place of a ready app (#974).
 * components/app-reveal.tsx uses the same signal so the two crossfade.
 */
export function LoadingScreen() {
  const ready = useBootReady();
  const [mounted, setMounted] = useState(true);
  const [offline, setOffline] = useState(false);

  // A slow launch says what's happening and offers a retry (#984). The line
  // itself fades in on a CSS delay, so a normal launch never shows it.
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    startBootGate();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const cold = document.documentElement.dataset.boot !== "warm";
    // Unmount on a timer rather than animationend, which iOS can drop
    // (docs/LESSONS.md, #356); under reduced motion nothing animates anyway.
    const timeout = setTimeout(() => setMounted(false), cold ? COLD_EXIT_MS : WARM_EXIT_MS);
    return () => clearTimeout(timeout);
  }, [ready]);

  if (!mounted) return null;

  return (
    <div className="loading-screen" data-loaded={ready}>
      <span className="loading-screen-word" aria-hidden="true">
        <span className="loading-screen-mark">J</span>
        {/* A grid track growing 0fr to 1fr widens this to fit "im" exactly,
            so the word recenters itself as it's drawn, in whatever font. */}
        <span className="loading-screen-tail">
          <span>
            <span>im</span>
          </span>
        </span>
      </span>
      {!ready && (
        <div className="loading-screen-slow">
          <p>{offline ? "You're offline" : "Still loading"}</p>
          <button type="button" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
