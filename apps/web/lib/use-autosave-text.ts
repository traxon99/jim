"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How long after the last keystroke the text saves. */
const SAVE_DELAY_MS = 600;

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
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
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
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  // Done editing and saved: follow the stored value again.
  useEffect(() => {
    if (!focused && draft !== null && draft.trim() === stored) setDraft(null);
  }, [focused, draft, stored]);

  return {
    error,
    value: draft ?? stored,
    onChange(text: string) {
      setDraft(text);
      pending.current = text;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    onFocus: () => setFocused(true),
    onBlur(refused = false) {
      setFocused(false);
      if (refused) {
        pending.current = null;
        setDraft(null);
        return;
      }
      void flush();
    },
  };
}
