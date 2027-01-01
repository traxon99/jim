import { AppState } from "react-native";
import JimShared from "../../../modules/jim-shared";
import { openStore } from "../db";
import { syncNow } from "../sync";
import { restTimer } from "../workout/rest";
import { applyInbox } from "./inbox";
import { createSnapshotWriter } from "./snapshot-writer";

/** A pull writes one table at a time; wait for a pause rather than write for each. */
const SETTLE_MS = 200;

let draining: Promise<void> = Promise.resolve();

/**
 * Applies what the extensions left, one pass at a time. It never rejects:
 * what failed stays in the file for the next pass.
 */
export function drainExtensionInbox(): Promise<void> {
  draining = draining
    .then(async () => {
      const applied = await applyInbox({ store: await openStore(), files: JimShared, restTimer });
      if (applied > 0) void syncNow();
    })
    .catch((error: unknown) => console.error("[inbox] drain failed:", error));
  return draining;
}

/** Keeps the snapshot current and the inbox empty for as long as the app runs. */
export function startExtensions(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanups: (() => void)[] = [];

  async function start() {
    const store = await openStore();
    if (stopped) return;
    const writer = createSnapshotWriter({
      store,
      rest: restTimer.get,
      save: (json) => JimShared.writeSnapshot(json),
    });
    let writing: Promise<void> = Promise.resolve();
    const write = () => {
      clearTimeout(timer);
      writing = writing
        .then(writer.write)
        .catch((error: unknown) => console.error("[snapshot] write failed:", error));
    };
    const writeSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(write, SETTLE_MS);
    };

    const inbox = JimShared.addListener("onInboxChanged", () => void drainExtensionInbox());
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void drainExtensionInbox();
        // It may be a new day.
        writeSoon();
      } else {
        // iOS may stop the app within seconds, so nothing waits.
        writer.settle();
        write();
      }
    });
    cleanups.push(
      () => inbox.remove(),
      () => appState.remove(),
      restTimer.subscribe(writeSoon),
      store.subscribe((topics) => {
        if (writer.changed(topics)) writeSoon();
      }),
    );
    await drainExtensionInbox();
    write();
  }

  start().catch((error: unknown) => console.error("[extensions] start failed:", error));
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const cleanup of cleanups) cleanup();
  };
}
