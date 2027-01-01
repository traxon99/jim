import type { Mutation, SyncTable } from "./types";

/**
 * A pending outbox entry. Its id (a UUIDv7) doubles as the FIFO drain order.
 * `failures` counts pushes the server answered with "error" for it (issue
 * #500), so one that keeps failing shows as a sync error rather than sitting
 * "pending" forever. It's never sent to the server.
 */
export type OutboxEntry = Mutation & { failures?: number };

/** This install's sync cursor and stable device id. */
export interface SyncMeta {
  cursor: number;
  deviceId: string;
  /**
   * The local schema version the cursor was earned under (issue #501). A pull
   * skips tables this version doesn't store yet, so after an upgrade adds one
   * the cursor starts over to fetch that table's existing rows.
   */
  schemaVersion?: number;
}

/** What's waiting to leave this device, and how much of it keeps being refused. */
export interface PendingCounts {
  queued: number;
  stuck: number;
}

export type SyncRow = Record<string, unknown> & { id: string };

/**
 * Whether a pulled row replaces the one already stored. Called with
 * `undefined` when nothing is stored under its id.
 */
export type ShouldReplace = (incoming: SyncRow, existing: SyncRow | undefined) => boolean;

/**
 * The on-device database as the sync engine sees it (ADR-031): Dexie on the
 * web, SQLite in the native app. Every implementation must pass
 * `localStoreContract` (./testing), so the two can't drift apart.
 */
export interface LocalStore {
  /** The local schema's version; it rises whenever a synced table is added. */
  readonly schemaVersion: number;

  /**
   * Writes a mutation's row and its outbox entry in one transaction: a write
   * is never visible locally without being queued, or the other way round.
   */
  commit(mutation: Mutation): Promise<void>;

  /** Every queued mutation, oldest first. */
  readOutbox(): Promise<OutboxEntry[]>;
  /** Drops mutations the server has settled. Unknown ids are ignored. */
  ackOutbox(ids: readonly string[]): Promise<void>;
  /** Adds one failure to each of these mutations, leaving them queued. */
  recordRejections(ids: readonly string[]): Promise<void>;
  /** How many mutations are queued, and how many have failed at least `maxFailures` times. */
  countOutbox(maxFailures: number): Promise<PendingCounts>;

  /**
   * Stores the pulled rows `shouldReplace` accepts, comparing and writing in
   * one transaction so a local edit can't land in between and be lost. Never
   * touches the outbox. A table this store doesn't have is ignored.
   */
  mergeRows(
    table: SyncTable,
    rows: readonly SyncRow[],
    shouldReplace: ShouldReplace,
  ): Promise<void>;

  /** The sync cursor and device id, created on first use and stable after that. */
  getMeta(): Promise<SyncMeta>;
  /** Saves the cursor and the schema version it was earned under, keeping the device id. */
  setCursor(cursor: number, schemaVersion: number | undefined): Promise<void>;
}
