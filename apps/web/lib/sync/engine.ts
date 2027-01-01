import {
  type SyncContext,
  drainOutbox as drainOutboxWith,
  pullChanges as pullChangesWith,
  runSyncCycle as runSyncCycleWith,
} from "@jim/core";
import { type JimDatabase, db } from "../db/schema";
import { cacheMissingThumbs } from "../photos/cache";
import { MAX_UPLOAD_FAILURES, drainPhotoUploads } from "../photos/upload-queue";
import { reportTelemetry } from "../telemetry/client";
import { APP_VERSION } from "../version";
import { dexieStore } from "./dexie-store";
import { syncStatus } from "./status";

// The sync protocol itself is @jim/core's (ADR-031), shared with the native
// app. This file gives it the web's database, photos, telemetry and triggers.

export { MAX_PUSH_FAILURES, PUSH_BATCH_SIZE, SYNC_REQUEST_TIMEOUT_MS } from "@jim/core";

export async function getDeviceId(database: JimDatabase = db): Promise<string> {
  return (await dexieStore(database).getMeta()).deviceId;
}

type RemoteCommandsHandler = (commands: unknown) => void;
let remoteCommandsHandler: RemoteCommandsHandler | null = null;

/**
 * Receives the force-refresh requests each pull carries (issue #808,
 * lib/pwa/remote-commands.ts). Registered by the app shell, so the engine
 * itself never wipes or reloads anything. Returns a cleanup.
 */
export function setRemoteCommandsHandler(handler: RemoteCommandsHandler): () => void {
  remoteCommandsHandler = handler;
  return () => {
    if (remoteCommandsHandler === handler) remoteCommandsHandler = null;
  };
}

function webContext(database: JimDatabase, fetchImpl: typeof fetch): SyncContext {
  return {
    store: dexieStore(database),
    status: syncStatus,
    fetch: fetchImpl,
    appVersion: APP_VERSION,
    // Progress photos' bytes (issue #835).
    attachments: {
      count: async () => ({
        queued: await database.photoUploads.count(),
        stuck: await database.photoUploads
          .filter((upload) => upload.failures >= MAX_UPLOAD_FAILURES)
          .count(),
      }),
      upload: () => drainPhotoUploads(database),
      download: () => cacheMissingThumbs(database),
    },
    onCommands: (commands) => remoteCommandsHandler?.(commands),
    // For the admin Failures page (issue #809).
    onFailure: ({ status, url, queued }) =>
      reportTelemetry({
        kind: "sync_failure",
        name: status ? `HTTP ${status}` : "Unreadable response",
        message: status ? new URL(url || "/", "http://x").pathname : "",
        detail: { queued },
      }),
  };
}

/** Pushes everything queued on this phone. See @jim/core's `drainOutbox`. */
export function drainOutbox(
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return drainOutboxWith(webContext(database, fetchImpl));
}

/** Pulls everything changed since the local cursor. See @jim/core's `pullChanges`. */
export function pullChanges(
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return pullChangesWith(webContext(database, fetchImpl));
}

/** One full sync cycle, single-flight per database. See @jim/core's `runSyncCycle`. */
export function runSyncCycle(
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  return runSyncCycleWith(webContext(database, fetchImpl));
}

const SYNC_INTERVAL_MS = 60_000;

/**
 * Wires up every foreground-driven sync trigger from ADR-002 — boot,
 * `visibilitychange` → visible, `online`, and a 60s interval while
 * foregrounded. Deliberately never a `sync` event: it doesn't exist on iOS
 * Safari (see docs/ARCHITECTURE.md §2, constraint 1). Session finalize is a
 * separate trigger, not wired here — S6 calls `runSyncCycle()` directly
 * when a session ends.
 *
 * Call once (e.g. from a client component's effect); returns a cleanup
 * function that removes every listener and stops the interval.
 * `onBootCycle` receives the boot cycle's promise, so the boot splash can
 * wait for it (components/sync-engine-boot.tsx).
 */
export function startSyncEngine(
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
  onBootCycle?: (cycle: Promise<void>) => void,
): () => void {
  const run = () => runSyncCycle(database, fetchImpl);

  const bootCycle = run();
  onBootCycle?.(bootCycle);

  const runInBackground = () => {
    run().catch((error: unknown) => {
      console.error("[sync] cycle failed:", error);
    });
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") runInBackground();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", runInBackground);
  const interval = setInterval(runInBackground, SYNC_INTERVAL_MS);

  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("online", runInBackground);
    clearInterval(interval);
  };
}
