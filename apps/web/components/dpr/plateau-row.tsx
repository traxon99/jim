"use client";

import type { DprContext } from "@/lib/dpr/calls";
import { changePlateau, liftPlateauState, plateauLine } from "@/lib/dpr/plateau";
import { showsPrpPlateau } from "@/lib/settings/features";
import type { DprPlateauChange } from "@jim/core";
import { useRef, useState } from "react";

const BUTTON =
  "press flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm font-medium";
const PRIMARY = "border-accent bg-accent/10";
const SECONDARY = "border-zinc-300 dark:border-zinc-700";

/**
 * A stalled lift's next plateau rung with Accept / Not now, or the rung it is
 * running with End (issue #914). Advanced only; nothing shows otherwise.
 */
export function PlateauRow({ context, exerciseId }: { context: DprContext; exerciseId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A second tap before the first save re-renders the row does nothing.
  const inFlight = useRef(false);
  if (!showsPrpPlateau(context.settings)) return null;
  const state = liftPlateauState(context, exerciseId);
  const line = state && plateauLine(state);
  if (!state || !line) return null;

  async function change(next: DprPlateauChange) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await changePlateau(context.settings.dprPlateau, next, context.today);
      if (!result.ok) setError(result.error);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const suggestion = state.suggestion;
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-zinc-500/10 px-3 py-2 dark:bg-zinc-400/10">
      <p className="flex min-w-0 items-baseline gap-2 text-sm">
        <span className="shrink-0 font-semibold">{state.active ? "Plateau" : "Stalled"}</span>
        <span className="min-w-0 truncate text-zinc-600 dark:text-zinc-400">{line}</span>
      </p>
      <div className="flex gap-2">
        {suggestion ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change({ accept: suggestion })}
              className={`${BUTTON} ${PRIMARY} flex-1`}
            >
              Accept
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change({ snooze: exerciseId, rung: suggestion.rung })}
              className={`${BUTTON} ${SECONDARY} flex-1`}
            >
              Not Now
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void change({ end: exerciseId })}
            className={`${BUTTON} ${SECONDARY} flex-1`}
          >
            End
          </button>
        )}
      </div>
      {error && <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{error}</p>}
    </div>
  );
}
