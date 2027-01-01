import { SYNC_DATE_FIELDS, normalizeDates } from "./date-fields";
import { isNewerWrite } from "./lww";
import type { SyncStatusStore } from "./status";
import type { LocalStore, PendingCounts, ShouldReplace, SyncRow } from "./store";
import type { LwwRow, SyncTable } from "./types";

/** The build the device runs, sent with each sync pull (issue #810: the admin version spread). */
export const APP_VERSION_HEADER = "x-jim-version";

/**
 * How long one sync request may take. On bad signal a hung request would
 * otherwise hold the single-flight cycle until iOS gives up, a minute or
 * more, and no later cycle could start (#684).
 */
export const SYNC_REQUEST_TIMEOUT_MS = 15_000;

/** Server rejections after which a queued mutation reads as a sync error, not pending (#500). */
export const MAX_PUSH_FAILURES = 3;

/**
 * Mutations per push request. A Strong/Hevy import (issue #241) queues
 * thousands at once, which as one request would outgrow the serverless
 * body limit and the time the route has to apply them one by one.
 */
export const PUSH_BATCH_SIZE = 200;

/**
 * Most pages one pull will fetch before yielding to the next sync cycle, so
 * a huge first sync can't hold the foreground forever; the cursor saved after
 * each page means the next cycle resumes where this one stopped.
 */
const MAX_PULL_PAGES = 50;

/** A failed sync request worth reporting: not a lost signal, not a signed-out session. */
export interface SyncFailure {
  /** The HTTP status, or null when a successful answer wasn't the JSON the route sends. */
  status: number | null;
  /** The response's URL, or null when the body was unreadable. */
  url: string | null;
  /** How much was waiting to leave the device. */
  queued: number;
}

/**
 * Uploads that ride along with sync but aren't outbox mutations, such as
 * photo bytes (issue #835). They count toward the status like mutations do.
 */
export interface SyncAttachments {
  count(): Promise<PendingCounts>;
  /** Before the push, so a write an upload queues goes out in the same cycle. */
  upload(): Promise<unknown>;
  /** After the pull, for bytes the pulled rows point at. */
  download(): Promise<unknown>;
}

/** What a platform supplies to run the sync protocol (ADR-031). */
export interface SyncContext {
  store: LocalStore;
  status: SyncStatusStore;
  /** Carries the session: cookies on the web, a bearer token in the native app. */
  fetch: typeof fetch;
  /** Prefixed to the route paths. Empty on the web, where they're same-origin. */
  baseUrl?: string;
  appVersion: string;
  attachments?: SyncAttachments;
  /** The force-refresh requests each pull carries (issue #808). */
  onCommands?: (commands: unknown) => void;
  onFailure?: (failure: SyncFailure) => void;
}

/** Everything waiting to leave this device: queued mutations plus attachments. */
async function pendingCounts({ store, attachments }: SyncContext): Promise<PendingCounts> {
  const mutations = await store.countOutbox(MAX_PUSH_FAILURES);
  const uploads = await attachments?.count();
  return {
    queued: mutations.queued + (uploads?.queued ?? 0),
    stuck: mutations.stuck + (uploads?.stuck ?? 0),
  };
}

async function refreshStatus(context: SyncContext): Promise<void> {
  const { queued, stuck } = await pendingCounts(context);
  if (queued === 0) context.status.set({ kind: "synced" });
  else context.status.set({ kind: stuck > 0 ? "error" : "pending", count: queued });
}

/**
 * One request to a sync route, or null once its failure has been surfaced:
 * `signed-out` for a 401, so the user is asked to sign in again rather than
 * shown a generic error forever (#487), `offline` when the request never got
 * an answer (no signal is the normal gym-basement case, not breakage, #665),
 * `error` for anything else, including a body that isn't the route's JSON
 * (e.g. a captive portal's HTML page).
 */
async function request<T>(
  context: SyncContext,
  path: string,
  init: { method?: string; headers: Record<string, string>; body?: string },
): Promise<T | null> {
  // Not AbortSignal.timeout: React Native doesn't have it.
  const controller = new AbortController();
  // Not context.fetch(...): a browser's fetch refuses to run as another object's method.
  const { fetch } = context;
  const timer = setTimeout(() => controller.abort(), SYNC_REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(`${context.baseUrl ?? ""}${path}`, {
        ...init,
        signal: controller.signal,
      });
    } catch {
      const { queued } = await pendingCounts(context);
      context.status.set({ kind: "offline", count: queued });
      return null;
    }

    if (response.ok && !response.redirected) {
      try {
        return (await response.json()) as T;
      } catch {
        // Reported below, like any other answer that isn't the route's.
      }
    }

    const { queued } = await pendingCounts(context);
    if (response.status === 401) {
      context.status.set({ kind: "signed-out", count: queued });
      return null;
    }
    context.onFailure?.({
      status: response.ok ? null : response.status,
      url: response.ok ? null : response.url,
      queued,
    });
    context.status.set({ kind: "error", count: queued });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Drains the outbox to POST /api/sync/push, oldest mutation first, in
 * batches of `PUSH_BATCH_SIZE`. Applied and duplicate mutations are removed;
 * anything the server reports as an error stays queued for the next cycle.
 * A network failure or non-2xx response stops the drain, leaving that batch
 * and everything after it untouched, and surfaces `offline` or `error`.
 */
export async function drainOutbox(context: SyncContext): Promise<void> {
  const { store } = context;
  const entries = await store.readOutbox();

  for (let start = 0; start < entries.length; start += PUSH_BATCH_SIZE) {
    const batch = entries.slice(start, start + PUSH_BATCH_SIZE);
    const body = await request<{ results: { id: string; status: string }[] }>(
      context,
      "/api/sync/push",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mutations: batch.map(({ id, table, entity }) => ({ id, table, entity })),
        }),
      },
    );
    if (!body) return;

    await store.ackOutbox(
      body.results
        // "stale" lost last-write-wins (#490): nothing to retry, and the pull
        // brings back the row that won.
        .filter((result) => ["applied", "duplicate", "stale"].includes(result.status))
        .map((result) => result.id),
    );
    await store.recordRejections(
      body.results.filter((result) => result.status === "error").map((result) => result.id),
    );
  }

  await refreshStatus(context);
}

/**
 * Rows of a table this device didn't store yet were skipped by earlier pulls
 * while the cursor moved past them (issue #501). When the local schema is
 * newer than the one the cursor was earned under, pull from the start once;
 * applying rows is idempotent, so re-pulling what's already here is safe. A
 * cursor from before this field existed is adopted as-is.
 */
async function restartCursorAfterSchemaUpgrade(store: LocalStore): Promise<void> {
  const meta = await store.getMeta();
  if (meta.schemaVersion === store.schemaVersion) return;
  const upgraded = meta.schemaVersion !== undefined && meta.schemaVersion < store.schemaVersion;
  await store.setCursor(upgraded ? 0 : meta.cursor, store.schemaVersion);
}

// "sets" is append-only (no local conflict possible), so a pulled row can
// always just be written straight in. Everything else is last-write-wins:
// "exercises" included, since S4 lets a user edit or clone a row (ADR-008).
const APPEND_ONLY_TABLES: ReadonlySet<string> = new Set<SyncTable>(["sets"]);

const always: ShouldReplace = () => true;
const whenNewer: ShouldReplace = (incoming, existing) =>
  !existing || isNewerWrite(incoming as unknown as LwwRow, existing as unknown as LwwRow);

/**
 * Applies one table's worth of pulled rows. `tableName` comes from the pull
 * response's JSON keys; one that isn't a synced table (e.g.
 * "scheduledWorkouts") is ignored rather than thrown on, since a stale client
 * tolerating a server-added table is safer than crashing the sync loop.
 */
export async function applyPulledRows(
  store: LocalStore,
  tableName: string,
  rows: readonly unknown[],
): Promise<void> {
  if (rows.length === 0 || !Object.hasOwn(SYNC_DATE_FIELDS, tableName)) return;
  const table = tableName as SyncTable;
  await store.mergeRows(
    table,
    rows.map((row) => normalizeDates(row as SyncRow, SYNC_DATE_FIELDS[table])),
    APPEND_ONLY_TABLES.has(table) ? always : whenNewer,
  );
}

/** Pulls everything changed since the local cursor, page by page (#489), and stores it. */
export async function pullChanges(context: SyncContext): Promise<void> {
  const { store } = context;
  await restartCursorAfterSchemaUpgrade(store);
  for (let page = 0; page < MAX_PULL_PAGES; page++) {
    const { cursor } = await store.getMeta();
    const body = await request<{
      cursor: number;
      hasMore?: boolean;
      changes: Record<string, unknown[]>;
      commands?: unknown;
    }>(context, `/api/sync/pull?since=${cursor}`, {
      headers: { [APP_VERSION_HEADER]: context.appVersion },
    });
    if (!body) return;

    for (const [tableName, rows] of Object.entries(body.changes)) {
      await applyPulledRows(store, tableName, rows);
    }
    await store.setCursor(body.cursor, store.schemaVersion);
    if (body.commands) context.onCommands?.(body.commands);
    if (!body.hasMore || body.cursor <= cursor) break;
  }

  await refreshStatus(context);
}

async function runSyncCycleOnce(context: SyncContext): Promise<void> {
  // Attachments first: finishing an upload queues its own write, which the
  // push below then carries (issue #835). A failed one stays queued and shows
  // in the status count.
  await context.attachments?.upload().catch((error: unknown) => {
    console.error("[sync] attachment upload failed:", error);
  });
  await drainOutbox(context);
  // A signed-out push would only be refused again by the pull, and one that
  // couldn't reach the server would only wait out another timeout.
  const { kind } = context.status.get();
  if (kind === "signed-out" || kind === "offline") return;
  await pullChanges(context);
  await context.attachments?.download().catch((error: unknown) => {
    console.error("[sync] attachment download failed:", error);
  });
}

interface CycleState {
  current: Promise<void>;
  /** The one follow-up cycle callers join while `current` is still running. */
  next: Promise<void> | null;
}

/** Per store, so tests with separate scratch stores never share a guard. */
const cycles = new WeakMap<LocalStore, CycleState>();

function startCycle(context: SyncContext): Promise<void> {
  const { store } = context;
  const state: CycleState = { current: runSyncCycleOnce(context), next: null };
  cycles.set(store, state);
  const release = () => {
    if (cycles.get(store) === state && !state.next) cycles.delete(store);
  };
  state.current.then(release, release);
  return state.current;
}

/**
 * One full sync cycle: push before pull, so a local edit reaches the server
 * before this same cycle might otherwise pull back a now-stale version of
 * the same row from another device.
 *
 * Single-flight per store (#532): boot, foregrounding, reconnecting, the
 * interval and session finalize all call this, and overlapping cycles would
 * POST the same batch twice and save the pull cursor out of order. A call
 * made while a cycle is running joins one shared follow-up cycle that starts
 * when it finishes (so an edit made mid-cycle is still pushed), however many
 * callers pile up.
 */
export function runSyncCycle(context: SyncContext): Promise<void> {
  const state = cycles.get(context.store);
  if (!state) return startCycle(context);
  if (!state.next) {
    state.next = state.current.catch(() => {}).then(() => startCycle(context));
  }
  return state.next;
}
