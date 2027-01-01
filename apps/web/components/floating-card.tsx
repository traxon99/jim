"use client";

import type { RoutineIconColor } from "@jim/core";
import { type AnimationEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface Props {
  /** Id of the card's heading, for aria-labelledby. */
  labelledBy: string;
  onClose: () => void;
  /**
   * A routine icon color to glow under the card when the frosted glass card
   * style is on (globals.css `.tinted-card`, issue #374).
   */
  tint?: RoutineIconColor;
  /**
   * "bottom" sits the card low, inset 8px from the sides and bottom like an
   * iOS 26 sheet, so its main action lands under the thumb (#856). Default
   * "center" floats it mid-screen (#278).
   */
  anchor?: "center" | "bottom";
  /** The grouped page grey behind `.surface` cards (the exercise card, #1032). */
  grouped?: boolean;
  /** Gets `close`, which plays the exit fade before calling onClose. */
  children: (close: () => void) => ReactNode;
}

/** Open cards, oldest first: only the top one answers Escape. */
const openCards: symbol[] = [];

let scrollLocks = 0;
let unlockedOverflow = { html: "", body: "" };

/**
 * Locks the page's scroll and returns the unlock. Counted, so a card closing
 * under another one can't unlock the page, nor restore "hidden" after both
 * close (#796).
 */
export function lockPageScroll(): () => void {
  const html = document.documentElement;
  const { body } = document;
  if (scrollLocks === 0) {
    unlockedOverflow = { html: html.style.overflow, body: body.style.overflow };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
  }
  scrollLocks += 1;
  return () => {
    scrollLocks -= 1;
    if (scrollLocks === 0) {
      html.style.overflow = unlockedOverflow.html;
      body.style.overflow = unlockedOverflow.body;
    }
  };
}

/**
 * A card floating centered over the blurred page (issue #278): the shell of
 * the pre-workout sheet and the DPR details card (issue #284). Tapping the
 * backdrop or pressing Escape closes it.
 *
 * Portaled to <body> so it never depends on where it's rendered from: the DPR
 * card opened from a routine row was trapped under the rows after it, which
 * painted straight through the card (docs/PWA.md §4, issue #387).
 */
export function FloatingCard({
  labelledBy,
  onClose,
  tint,
  anchor = "center",
  grouped = false,
  children,
}: Props) {
  const bottom = anchor === "bottom";
  // Closing plays the exit fade (globals.css .sheet-backdrop) before handing
  // control back; reduced motion skips straight to onClose, since no
  // animationend would ever fire.
  const [closing, setClosing] = useState(false);
  const requestClose = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) onClose();
    else setClosing(true);
  }, [onClose]);
  const handleAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (closing && event.target === event.currentTarget) onClose();
  };
  // Backstop: a missed animationend (iOS drops it when the animation is
  // interrupted) left the card up until a second tap. The exit is 160ms.
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(onClose, 400);
    return () => clearTimeout(timer);
  }, [closing, onClose]);

  // Cards can stack (an exercise card over the pre-workout sheet, #796):
  // Escape closes only the top one, and the page unlocks when the last closes.
  const [token] = useState(() => Symbol("floating-card"));
  useEffect(() => {
    openCards.push(token);
    return () => {
      const index = openCards.indexOf(token);
      if (index >= 0) openCards.splice(index, 1);
    };
  }, [token]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && openCards.at(-1) === token) requestClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [requestClose, token]);

  // `fixed` doesn't stop the page underneath from scrolling (docs/PWA.md §2).
  useEffect(() => lockPageScroll(), []);

  // Portals need the DOM, so the card appears once mounted (it's only ever
  // opened by a tap or a client-side route, so there's no visible delay).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    // z-20: a full-screen overlay, above the tab bar and in-flow chrome
    // (docs/PWA.md §4). Only shown from the Workout tab, never alongside
    // FocusView or the exercise picker. The card floats centered, inset from
    // every edge so the blurred page stays visible around it (issue #278).
    <div
      data-closing={closing}
      onAnimationEnd={handleAnimationEnd}
      className={`sheet-backdrop fixed inset-0 z-20 flex justify-center overscroll-none bg-black/30 backdrop-blur-sm ${
        bottom ? "items-end px-2" : "items-center px-4"
      }`}
      style={{
        paddingTop: "max(16px, var(--top-inset))",
        paddingBottom: bottom
          ? "max(8px, env(safe-area-inset-bottom))"
          : "max(16px, env(safe-area-inset-bottom))",
      }}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={requestClose}
        // `absolute!`: globals.css gives every enabled button `position: relative`
        // (for the tap ripple), and unlayered CSS beats the utilities layer, so
        // plain `absolute` left this a zero-size flex item and backdrop taps did nothing.
        className="absolute! inset-0 touch-none"
      />
      <section
        aria-labelledby={labelledBy}
        data-tint={tint}
        className={`sheet-panel relative flex max-h-full min-h-0 w-full max-w-md flex-col overflow-hidden border border-zinc-200 shadow-2xl dark:border-zinc-800 ${
          grouped
            ? "bg-background"
            : bottom
              ? "bg-white dark:bg-zinc-900"
              : "bg-white dark:bg-zinc-950"
        } ${grouped ? "rounded-[calc(var(--radius-card)+0.75rem)]" : bottom ? "rounded-[38px]" : "rounded-2xl"} ${tint ? "tinted-card" : ""}`}
      >
        {children(requestClose)}
      </section>
    </div>,
    document.body,
  );
}
