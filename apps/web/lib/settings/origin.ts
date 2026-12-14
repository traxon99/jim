/**
 * Settings opens from the Friends header (#948) and from Profile, and its back button
 * returns there. The sub-screens link back to plain /profile/settings, so the origin
 * is remembered for the visit (sessionStorage) and a ?from= on the entry link wins.
 */
export const SETTINGS_ORIGIN_KEY = "jim:settings-from";

export const SETTINGS_ORIGIN_BACK = {
  friends: { href: "/home", label: "Friends" },
  profile: { href: "/profile", label: "Profile" },
} as const;

export type SettingsOrigin = keyof typeof SETTINGS_ORIGIN_BACK;

function isOrigin(value: unknown): value is SettingsOrigin {
  return value === "friends" || value === "profile";
}

/** The entry link's ?from= wins; otherwise the remembered origin; otherwise Friends. */
export function resolveSettingsOrigin(param: unknown, stored: string | null): SettingsOrigin {
  if (isOrigin(param)) return param;
  if (isOrigin(stored)) return stored;
  return "friends";
}
