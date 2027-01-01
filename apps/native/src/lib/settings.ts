import { type AccountSettings, DEFAULT_SETTINGS } from "@jim/core";
import type { SqliteStore } from "./db";
import { useLive } from "./db/use-live";

export type Settings = AccountSettings;

const SETTINGS_KEY = "settings";
export const SETTINGS_TOPIC = `kv:${SETTINGS_KEY}` as const;

/** The account's settings as last fetched, over the server's defaults until the first sync. */
export async function readSettings(store: Pick<SqliteStore, "readValue">): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await store.readValue<Partial<Settings>>(SETTINGS_KEY)) };
}

export function saveSettings(store: SqliteStore, settings: Partial<Settings>): Promise<void> {
  return store.writeValue(SETTINGS_KEY, settings);
}

export function useSettings(): Settings {
  return useLive([SETTINGS_TOPIC], readSettings) ?? DEFAULT_SETTINGS;
}
