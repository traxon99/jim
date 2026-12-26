import { GarminApiError, call } from "./client";

// Garmin's personal API (issue #972): the account owner's own key buys a
// token that lasts a day, and the token reads that account's data.
// https://developer.garmin.com/gc-developer-program/personal/

const API = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
/** Asked for again this long before it runs out. */
const EXPIRY_MARGIN_MS = 10 * 60_000;

export interface PersonalToken {
  accessToken: string;
  expiresAt: Date;
}

/** What a key can look like: anything that is safe in a header. */
export function isPersonalKey(value: unknown): value is string {
  return typeof value === "string" && /^[\x21-\x7e]{8,4096}$/.test(value);
}

/** The JWT's own expiry; Garmin's answer is the bare token with nothing beside it. */
function tokenExpiry(token: string): number | null {
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    const exp = (claims as { exp?: unknown } | null)?.exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** The whole body. A connection that drops halfway is a failure, never an empty answer. */
async function readText(response: Response): Promise<string> {
  try {
    return (await response.text()).trim();
  } catch {
    throw new GarminApiError(0, "Garmin is unreachable");
  }
}

export async function personalToken(key: string): Promise<PersonalToken> {
  const response = await call(`${API}${TOKEN_PATH}`, {
    method: "POST",
    headers: { accept: "*/*", authorization: `ApiKey ${key}` },
  });
  const accessToken = await readText(response);
  const expiry = tokenExpiry(accessToken);
  if (!expiry) throw new GarminApiError(502, "Garmin sent an unexpected token response");
  return { accessToken, expiresAt: new Date(expiry - EXPIRY_MARGIN_MS) };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** One JSON read; null when Garmin has nothing for it (a 204, or an empty body). */
export async function personalGet(token: string, path: string): Promise<unknown> {
  const response = await call(`${API}${path}`, {
    headers: { ...bearer(token), accept: "application/json" },
  });
  const body = await readText(response);
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    throw new GarminApiError(502, "Garmin sent something other than JSON");
  }
}

/** An activity's original file, zipped. */
export async function personalFile(token: string, activityId: string): Promise<Uint8Array> {
  const response = await call(
    `${API}/download-service/files/activity/${encodeURIComponent(activityId)}`,
    { headers: { ...bearer(token), accept: "*/*" } },
  );
  try {
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new GarminApiError(0, "Garmin is unreachable");
  }
}
