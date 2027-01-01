import { useEffect, useState } from "react";
import { type SqliteStore, type StoreTopic, openStore } from ".";

/** A pull writes one table at a time; wait for a pause rather than re-read for each. */
const SETTLE_MS = 30;

/**
 * Reads from the store, and again whenever one of `topics` changes: the
 * native `useLiveQuery`. Undefined until the first read lands. Whatever else
 * `read` depends on goes in `key`: a new key starts over, and what the old
 * one read is never shown for it.
 */
export function useLive<T>(
  topics: readonly StoreTopic[],
  read: (store: SqliteStore) => Promise<T>,
  key = "",
): T | undefined {
  const [result, setResult] = useState<{ key: string; value: T }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for everything `read` closes over.
  useEffect(() => {
    let stopped = false;
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = 0;

    openStore()
      .then(async (store) => {
        if (stopped) return;
        const refresh = async () => {
          const turn = ++started;
          const value = await read(store);
          // A slower, older read must not replace a newer one.
          if (!stopped && turn === started) setResult({ key, value });
        };
        const report = (error: unknown) => console.error("[store] read failed:", error);
        unsubscribe = store.subscribe((changed) => {
          if (!changed.some((topic) => topics.includes(topic))) return;
          clearTimeout(timer);
          timer = setTimeout(() => refresh().catch(report), SETTLE_MS);
        });
        await refresh();
      })
      .catch((error: unknown) => console.error("[store] read failed:", error));

    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [key]);

  return result?.key === key ? result.value : undefined;
}
