import type { SettingsRow } from "@/lib/db/schema";
import { DEFAULT_SETTINGS as DEFAULTS } from "@jim/core";

/** The shared defaults (`@jim/core`) as the cached singleton row. */
export const DEFAULT_SETTINGS: SettingsRow = { ...DEFAULTS, id: "me" };
