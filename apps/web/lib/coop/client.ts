import { type Result, apiRequest } from "@/lib/api/client";
import type { CoopCheer, CoopState, ShareSnapshot } from "@jim/core";
import type { CoopView } from "./types";

export function createCoop(snapshot: ShareSnapshot, fetchImpl: typeof fetch = fetch) {
  return apiRequest<{ code: string }>(
    "/api/coop",
    { method: "POST", body: JSON.stringify({ snapshot }) },
    "Couldn't make the link",
    fetchImpl,
  );
}

export function openCoop(code: string, fetchImpl: typeof fetch = fetch): Promise<Result<CoopView>> {
  return apiRequest<CoopView>(
    `/api/coop/${encodeURIComponent(code)}`,
    undefined,
    "Couldn't open it",
    fetchImpl,
  );
}

export function joinCoop(code: string, fetchImpl: typeof fetch = fetch) {
  return apiRequest<CoopView>(
    `/api/coop/${encodeURIComponent(code)}/join`,
    { method: "POST" },
    "Couldn't join",
    fetchImpl,
  );
}

/** The live tick: saves your summary (when given) and returns everyone's. */
export function tickCoop(
  code: string,
  body: { sessionId?: string; state?: CoopState },
  fetchImpl: typeof fetch = fetch,
) {
  return apiRequest<CoopView>(
    `/api/coop/${encodeURIComponent(code)}/state`,
    { method: "POST", body: JSON.stringify(body) },
    "Couldn't reach the group",
    fetchImpl,
  );
}

export function leaveCoop(code: string, fetchImpl: typeof fetch = fetch) {
  return apiRequest<{ ok: true }>(
    `/api/coop/${encodeURIComponent(code)}/leave`,
    { method: "POST" },
    "Couldn't leave",
    fetchImpl,
  );
}

export function cheerCoop(
  code: string,
  to: string,
  emoji: CoopCheer,
  fetchImpl: typeof fetch = fetch,
) {
  return apiRequest<{ ok: true }>(
    `/api/coop/${encodeURIComponent(code)}/cheer`,
    { method: "POST", body: JSON.stringify({ to, emoji }) },
    "Couldn't send it",
    fetchImpl,
  );
}

/** The link a friend opens. */
export function coopUrl(code: string, origin = window.location.origin): string {
  return `${origin}/coop/${code}`;
}
