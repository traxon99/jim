export type SyncStatus =
  | { kind: "synced" }
  | { kind: "pending"; count: number }
  | { kind: "error"; count: number }
  /** The request never reached the server (no signal, or it timed out). Not an error (#665). */
  | { kind: "offline"; count: number }
  /** The server answered 401: the session expired or was revoked. */
  | { kind: "signed-out"; count: number };

export interface SyncStatusStore {
  get(): SyncStatus;
  set(next: SyncStatus): void;
  /** For `useSyncExternalStore` in React components. */
  subscribe(listener: () => void): () => void;
}

export function createSyncStatusStore(): SyncStatusStore {
  let status: SyncStatus = { kind: "synced" };
  const listeners = new Set<() => void>();
  return {
    get: () => status,
    set(next) {
      status = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
