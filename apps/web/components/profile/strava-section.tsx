"use client";

import { SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SWITCH_CLASS } from "@/components/switch-class";
import { disconnectStrava, setStravaAutoPost } from "@/lib/strava/client-api";
import {
  patchStravaConnection,
  refreshStravaConnection,
  useStravaConnection,
} from "@/lib/strava/use-strava";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

const RESULT_MESSAGES: Record<string, string> = {
  denied: "Strava wasn't connected. Allow Jim to upload activities and try again.",
  error: "Couldn't connect Strava. Try again.",
};

/** Settings → Connections → Strava (issue #836): connect, who it's connected as, auto-post, disconnect. */
export function StravaSection() {
  const { load, refresh } = useStravaConnection();
  const result = useSearchParams().get("strava");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAutoPost(next: boolean) {
    setError(null);
    patchStravaConnection({ autoPost: next });
    const saved = await setStravaAutoPost(next);
    if (!saved.ok) {
      patchStravaConnection({ autoPost: !next });
      setError(saved.error);
    }
  }

  async function handleDisconnect() {
    setError(null);
    setBusy(true);
    try {
      const done = await disconnectStrava();
      if (!done.ok) {
        setError(done.error);
        return;
      }
      await refreshStravaConnection();
    } finally {
      setBusy(false);
    }
  }

  if (load.status === "loading") return null;

  return (
    <div className="flex w-full flex-col gap-5 text-left">
      {load.status === "error" && (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
            {load.error}
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="press min-h-11 rounded-full bg-zinc-900/[0.07] px-5 text-[15px] font-semibold dark:bg-white/[0.12]"
          >
            Try again
          </button>
        </div>
      )}

      {load.status === "ready" && !load.configured && (
        <p className="px-1 text-[15px] text-zinc-600 dark:text-zinc-400">
          Strava isn't set up for this version of Jim yet.
        </p>
      )}

      {load.status === "ready" && load.configured && !load.connected && (
        <a
          href="/api/strava/connect"
          data-ripple
          className="press flex min-h-13 items-center justify-center rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground"
        >
          Connect Strava
        </a>
      )}

      {load.status === "ready" && load.connected && (
        <>
          <div className={SETTINGS_GROUP}>
            <p className={`allow-pwa-select ${SETTINGS_ROW}`}>
              <span className="shrink-0 font-medium">Account</span>
              <span className="min-w-0 flex-1 truncate text-right text-zinc-500 dark:text-zinc-400">
                {load.athleteName ?? "Connected"}
              </span>
            </p>
            <label className={SETTINGS_ROW}>
              <span className="min-w-0 flex-1 font-medium">Auto-post to Strava</span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={load.autoPost}
                checked={load.autoPost}
                onChange={(event) => void handleAutoPost(event.target.checked)}
                className={SWITCH_CLASS}
              />
            </label>
          </div>
          <div className={SETTINGS_GROUP}>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              disabled={busy}
              className="min-h-12 w-full px-4 py-3 text-base font-semibold text-red-600 disabled:opacity-50 dark:text-red-400"
            >
              {busy ? "Disconnecting…" : "Disconnect"}
            </button>
          </div>
        </>
      )}

      {result && RESULT_MESSAGES[result] && load.status === "ready" && !load.connected && (
        <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
          {RESULT_MESSAGES[result]}
        </p>
      )}
      {error && (
        <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
