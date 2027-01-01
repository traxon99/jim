import { applyInboxEntry, drainInbox, loadActiveWorkout } from "@jim/core";
import { readAccount } from "../auth/account";
import type { SqliteStore } from "../db/sqlite-store";
import { loadProgression } from "../workout/progression";
import type { RestTimer } from "../workout/rest-timer";
import { workoutStore } from "../workout/store";

const APPLIED_KEY = "inboxApplied";
/** How many applied ids are remembered: far more than can be sent twice. */
const APPLIED_KEPT = 500;

export interface InboxPorts {
  store: SqliteStore;
  files: { takeInbox(): Promise<string | null>; finishInbox(): Promise<void> };
  restTimer: Pick<RestTimer, "start" | "skip">;
  now?: () => Date;
}

/** Applies what the extensions left in the inbox. Resolves to how many entries it applied. */
export async function applyInbox(ports: InboxPorts): Promise<number> {
  const { store, files, restTimer, now = () => new Date() } = ports;
  const text = await files.takeInbox();
  if (text === null) return 0;
  const account = await readAccount(store);
  // Signed out: whoever these were for has left this phone.
  if (!account) {
    await files.finishInbox();
    return 0;
  }

  const applied = (await store.readValue<string[]>(APPLIED_KEY)) ?? [];
  let count = 0;
  const done = await drainInbox(text, {
    wasApplied: (id) => applied.includes(id),
    async recordApplied(id) {
      applied.push(id);
      count++;
      await store.writeValue(APPLIED_KEY, applied.slice(-APPLIED_KEPT));
    },
    async apply(entry) {
      const at = now();
      const workouts = workoutStore(store);
      const { rest } = await applyInboxEntry(workouts, entry, {
        userId: account.id,
        now: at,
        loadWorkout: async (session) =>
          loadActiveWorkout(workouts, session, await loadProgression(store, at)),
      });
      if (rest === "stop") restTimer.skip();
      else if (rest) restTimer.start(rest.sessionId, rest.seconds, rest.startedAt);
    },
    onError: (error) => console.error("[inbox] entry failed:", error),
  });
  if (done) await files.finishInbox();
  return count;
}
