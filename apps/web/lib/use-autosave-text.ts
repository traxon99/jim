"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How long after the last keystroke the text saves. */
const SAVE_DELAY_MS = 600;
/** Long enough for the saved value to come back from the live query. */
const SETTLE_MS = 300;

/**
 * A text field that saves as it's typed: a moment after the last keystroke,
 * and right away when focus leaves, the app goes to the background or the
 * screen closes. While nobody is editing it shows the stored value, so a
 * change synced from another device lands without replacing typing (#519).
 * `onBlur(true)` drops what was typed (a blank name) and shows the stored
 * value again; `save` ignores such a value too.
 */
export function useAutosaveText(stored: string, save: (text: string) => Promise<void>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const saveRef = useRef(save);
  saveRef.current = save;

  /** Saves what's waiting, after any save still running. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    queue.current = queue.current.then(async () => {
      const text = pending.current;
      pending.current = null;
      if (text === null) return;
      try {
        await saveRef.current(text.trim());
        setError(false);
      } catch {
        // Keep it for the next blur or keystroke, unless newer text is waiting.
        pending.current ??= text;
        setError(true);
      }
    });
    return queue.current;
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      if (settle.current) clearTimeout(settle.current);
      void flush();
    };
  }, [flush]);

  function stopSettling() {
    if (settle.current) clearTimeout(settle.current);
    settle.current = null;
  }

  return {
    error,
    value: draft ?? stored,
    onChange(text: string) {
      stopSettling();
      setDraft(text);
      pending.current = text;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    onFocus: stopSettling,
    onBlur(refused = false) {
      if (refused) {
        pending.current = null;
        setDraft(null);
        setError(false);
      }
      // Done editing: follow the stored value again, whatever it is by then. A
      // failed save keeps the text on screen, still waiting to be saved.
      stopSettling();
      settle.current = setTimeout(() => {
        void flush().then(() => {
          if (pending.current === null) setDraft(null);
        });
      }, SETTLE_MS);
      void flush();
    },
  };
}
