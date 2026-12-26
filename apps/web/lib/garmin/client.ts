import { createHash, createHmac } from "node:crypto";
import type { GarminConfig } from "./config";

// Garmin's OAuth 2.0 PKCE and user endpoints (issue #966), over the global
// fetch so tests can fake it at the network boundary. Every call has a
// timeout (#684).

const AUTHORIZE_URL = "https://connect.garmin.com/oauth2Confirm";
const TOKEN_URL = "https://diauth.garmin.com/di-oauth2-service/oauth/token";
const API_HOST = "apis.garmin.com";
const API = `https://${API_HOST}/wellness-api/rest`;
const TIMEOUT_MS = 15_000;
/** Garmin asks for tokens to be renewed ten minutes early. */
const EXPIRY_MARGIN_SECONDS = 600;

export interface GarminTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  refreshExpiresAt: Date | null;
}

/** A Garmin call that didn't succeed; `status` is 0 when the network failed. */
export class GarminApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }

  /** Garmin no longer accepts this link: revoked, or the refresh token ran out. */
  get signedOut(): boolean {
    return this.status === 400 || this.status === 401 || this.status === 403;
  }
}

/** A request to Garmin, throwing GarminApiError for anything but success. */
export async function call(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    // A redirect could lead off Garmin's hosts, so none is followed.
    response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GarminApiError(0, "Garmin is unreachable");
  }
  if (!response.ok) throw new GarminApiError(response.status, `Garmin answered ${response.status}`);
  return response;
}

/**
 * The PKCE verifier for one sign-in, derived from its signed `state` so
 * nothing has to be kept between leaving for Garmin and coming back.
 */
function verifierFor(state: string, config: GarminConfig): string {
  return createHmac("sha256", `jim-garmin-pkce:${config.tokenKey}`)
    .update(state)
    .digest("base64url");
}

export function authorizeUrl(config: GarminConfig, state: string, redirectUri: string): URL {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set(
    "code_challenge",
    createHash("sha256").update(verifierFor(state, config)).digest("base64url"),
  );
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url;
}

async function requestTokens(
  config: GarminConfig,
  grant: Record<string, string>,
): Promise<GarminTokens> {
  const response = await call(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      ...grant,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (
    typeof body?.access_token !== "string" ||
    typeof body.refresh_token !== "string" ||
    typeof body.expires_in !== "number"
  ) {
    throw new GarminApiError(502, "Garmin sent an unexpected token response");
  }
  const now = Date.now();
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: new Date(now + (body.expires_in - EXPIRY_MARGIN_SECONDS) * 1000),
    refreshExpiresAt:
      typeof body.refresh_token_expires_in === "number"
        ? new Date(now + body.refresh_token_expires_in * 1000)
        : null,
  };
}

export function exchangeCode(
  config: GarminConfig,
  code: string,
  state: string,
  redirectUri: string,
): Promise<GarminTokens> {
  return requestTokens(config, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifierFor(state, config),
    redirect_uri: redirectUri,
  });
}

/** Garmin replaces the refresh token each time: the new one must be stored. */
export function refreshTokens(config: GarminConfig, refreshToken: string): Promise<GarminTokens> {
  return requestTokens(config, { grant_type: "refresh_token", refresh_token: refreshToken });
}

const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });

/** Garmin's id for the account, the same after a reconnect. */
export async function fetchGarminUserId(accessToken: string): Promise<string> {
  const response = await call(`${API}/user/id`, { headers: bearer(accessToken) });
  const body = (await response.json().catch(() => null)) as { userId?: unknown } | null;
  if (typeof body?.userId !== "string" || !body.userId) {
    throw new GarminApiError(502, "Garmin sent no user id");
  }
  return body.userId;
}

/** Ends Garmin's side of the link, which its agreement asks for on disconnect. */
export async function deleteRegistration(accessToken: string): Promise<void> {
  await call(`${API}/user/registration`, { method: "DELETE", headers: bearer(accessToken) });
}

/** Whether a notification's callback address is Garmin's own API (#508). */
export function isGarminCallback(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.host === API_HOST &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith("/wellness-api/")
    );
  } catch {
    return false;
  }
}

/** The data behind a ping: the address carries its own short-lived token. */
export async function fetchCallback(url: string): Promise<unknown[]> {
  if (!isGarminCallback(url)) throw new GarminApiError(400, "Not a Garmin address");
  const response = await call(url, { method: "GET" });
  const body: unknown = await response.json().catch(() => null);
  return Array.isArray(body) ? body : [];
}
