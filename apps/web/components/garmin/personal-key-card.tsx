"use client";

import { FloatingCard } from "@/components/floating-card";
import { SheetClose } from "@/components/garmin/sheet-close";
import { connectGarminKey } from "@/lib/garmin/client-api";
import { refreshGarminConnection } from "@/lib/garmin/use-garmin";
import { useId, useRef, useState } from "react";

/** Garmin's own page for making a key, which it shows once. */
const KEY_PAGE = "https://connect.garmin.com/app/settings/personalApiToken";

/** Connects Garmin with the user's own personal API key (issue #972). */
export function PersonalKeyCard({ onClose }: { onClose: () => void }) {
  const headingId = useId();
  const errorId = useId();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State lands a render late; a ref stops a double tap sending two (#491).
  const running = useRef(false);
  /** The key is saved; only showing the connection is left (#530). */
  const saved = useRef(false);

  async function connect(close: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      if (!saved.current) {
        const connected = await connectGarminKey(key.trim());
        if (!connected.ok) {
          setError(connected.error);
          return;
        }
        saved.current = true;
      }
      // The first pull starts by itself once the connection shows (use-garmin.ts).
      if (await refreshGarminConnection()) close();
      else setError("Connected, but couldn’t load it. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <FloatingCard labelledBy={headingId} onClose={onClose}>
      {(close) => (
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void connect(close);
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id={headingId} className="text-xl leading-tight font-bold tracking-[-0.02em]">
              Personal API key
            </h2>
            <SheetClose onClick={close} />
          </div>
          <input
            type="password"
            // Not a password to save or fill in: browsers skip "off" here, not this.
            autoComplete="new-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            value={key}
            onChange={(event) => {
              setKey(event.target.value);
              saved.current = false;
              setError(null);
            }}
            placeholder="Paste key"
            aria-label="Garmin personal API key"
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            className="min-h-12 w-full min-w-0 rounded-control bg-zinc-900/[0.07] px-4 text-base dark:bg-white/[0.12]"
          />
          {error && (
            <p id={errorId} role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || key.trim() === ""}
            aria-busy={busy}
            className="press min-h-12 rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
          <a
            href={KEY_PAGE}
            target="_blank"
            rel="noreferrer"
            data-ripple
            className="press flex min-h-11 items-center justify-center rounded-full px-4 text-[15px] font-semibold"
          >
            Create a key at Garmin
          </a>
        </form>
      )}
    </FloatingCard>
  );
}
