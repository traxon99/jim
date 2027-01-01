// Co-op live workouts (issue #976): the link code, the workout summary each
// member's phone posts while lifting, and how another member reads it.

import { LB_PER_KG } from "../units";

/** No 0/O, 1/I/L: the code is read aloud and typed off a friend's screen. */
export const COOP_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const COOP_CODE_LENGTH = 8;

const CODE_PATTERN = new RegExp(`^[${COOP_CODE_ALPHABET}]{${COOP_CODE_LENGTH}}$`);

/** A fresh random link code. */
export function generateCoopCode(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) => {
    globalThis.crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
    return bytes;
  },
): string {
  const bytes = random(new Uint8Array(COOP_CODE_LENGTH));
  let code = "";
  for (const byte of bytes) code += COOP_CODE_ALPHABET[byte % COOP_CODE_ALPHABET.length];
  return code;
}

/** A well-formed code, upper-cased (a typed code may be lower case). */
export function normalizeCoopCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/** The cheers a member can send another, in the crew sheet's order. */
export const COOP_CHEERS = ["👊", "🔥", "💪", "👏"] as const;
export type CoopCheer = (typeof COOP_CHEERS)[number];

export function isCoopCheer(value: unknown): value is CoopCheer {
  return typeof value === "string" && (COOP_CHEERS as readonly string[]).includes(value);
}

export interface CoopSet {
  weight: number | null;
  reps: number | null;
}

/** One lift of a member's workout and the working sets logged on it. */
export interface CoopLift {
  /** Matches the same lift across members: the catalog slug, else the name. */
  key: string;
  name: string;
  /** Working sets planned for it, or null when the plan doesn't say. */
  planned: number | null;
  sets: CoopSet[];
}

export interface CoopPr {
  /** The set that set it, so each PR is shown once. */
  id: string;
  lift: string;
  weight: number | null;
  reps: number | null;
  at: string;
}

/** What a member's phone posts about its own workout. */
export interface CoopState {
  units: "lb" | "kg";
  setsDone: number;
  setsPlanned: number | null;
  /** The lift being worked on now (last logged, else the first left), by key. */
  current: string | null;
  lastSetAt: string | null;
  /** The rest after the last set, in seconds. */
  restSeconds: number;
  finished: boolean;
  lifts: CoopLift[];
  prs: CoopPr[];
}

const MAX_LIFTS = 30;
const MAX_SETS = 30;
const MAX_PRS = 10;
const MAX_TEXT = 120;

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, MAX_TEXT) : null;
}

function count(value: unknown, max = 10_000): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 100_000
    ? value
    : null;
}

function isoTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A posted state, checked and capped; null when it isn't one. */
export function parseCoopState(raw: unknown): CoopState | null {
  const value = record(raw);
  if (!value) return null;
  if (value.units !== "lb" && value.units !== "kg") return null;
  const setsDone = count(value.setsDone);
  if (setsDone === null) return null;
  const lifts: CoopLift[] = [];
  for (const item of Array.isArray(value.lifts) ? value.lifts : []) {
    if (lifts.length >= MAX_LIFTS) break;
    const lift = record(item);
    const key = text(lift?.key);
    const name = text(lift?.name);
    if (!lift || !key || !name) continue;
    const sets: CoopSet[] = [];
    for (const entry of Array.isArray(lift.sets) ? lift.sets.slice(0, MAX_SETS) : []) {
      const set = record(entry);
      if (set) sets.push({ weight: amount(set.weight), reps: count(set.reps) });
    }
    lifts.push({ key, name, planned: count(lift.planned, 100), sets });
  }
  const prs: CoopPr[] = [];
  for (const item of Array.isArray(value.prs) ? value.prs : []) {
    if (prs.length >= MAX_PRS) break;
    const pr = record(item);
    const id = text(pr?.id);
    const lift = text(pr?.lift);
    const at = isoTime(pr?.at);
    if (!pr || !id || !lift || !at) continue;
    prs.push({ id, lift, weight: amount(pr.weight), reps: count(pr.reps), at });
  }
  return {
    units: value.units,
    setsDone,
    setsPlanned: count(value.setsPlanned),
    current: text(value.current),
    lastSetAt: isoTime(value.lastSetAt),
    restSeconds: count(value.restSeconds, 3600) ?? 90,
    finished: value.finished === true,
    lifts,
    prs,
  };
}

/** The key that matches a lift across members' catalogs. */
export function coopLiftKey(exercise: { slug?: string | null; name: string }): string {
  return exercise.slug?.trim() || exercise.name.trim().toLowerCase();
}

/** A friend's weight in the viewer's units, to the nearest half. */
export function convertCoopWeight(
  weight: number | null,
  from: "lb" | "kg",
  to: "lb" | "kg",
): number | null {
  if (weight === null || from === to) return weight;
  const converted = to === "kg" ? weight / LB_PER_KG : weight * LB_PER_KG;
  return Math.round(converted * 2) / 2;
}

export type CoopStatus = "lifting" | "resting" | "done" | "away" | "waiting";

/** Past this, a phone that stopped posting reads as away (closed or locked). */
export const COOP_AWAY_MS = 2 * 60_000;

/** What a member is doing now, from their last posted state. */
export function coopStatus(state: CoopState | null, stateAt: string | null, now: Date): CoopStatus {
  if (!state) return "waiting";
  if (state.finished) return "done";
  if (!stateAt || now.getTime() - Date.parse(stateAt) > COOP_AWAY_MS) return "away";
  if (state.lastSetAt) {
    const since = now.getTime() - Date.parse(state.lastSetAt);
    if (since >= 0 && since < state.restSeconds * 1000) return "resting";
  }
  return "lifting";
}

/** How far through their plan a member is, 0 to 1. */
export function coopProgress(state: CoopState | null): number {
  if (!state) return 0;
  if (state.finished) return 1;
  const planned = Math.max(state.setsPlanned ?? 0, state.setsDone);
  return planned > 0 ? Math.min(1, state.setsDone / planned) : 0;
}

/** The name of the lift a member is on now, if any. */
export function coopCurrentLiftName(state: CoopState | null): string | null {
  if (!state?.current) return null;
  return state.lifts.find((lift) => lift.key === state.current)?.name ?? null;
}

/** Recent enough to drop in as a capsule when first seen. */
export const COOP_FRESH_MS = 2 * 60_000;

export function isFreshCoopEvent(at: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(at);
  return age >= -60_000 && age < COOP_FRESH_MS;
}
