import { createSyncStatusStore } from "@jim/core";

export type { SyncStatus } from "@jim/core";

export const syncStatus = createSyncStatusStore();

export const getSyncStatus = syncStatus.get;
/** For `useSyncExternalStore` in React components. */
export const subscribeSyncStatus = syncStatus.subscribe;
