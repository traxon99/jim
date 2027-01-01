"use client";

import { SetValueError } from "@/lib/sessions/set-actions";
import { useCallback, useState } from "react";

/**
 * A set value the server can't store, shown inline under the set rows
 * (issue #985) instead of a browser alert. `catcher` goes on a log's promise;
 * anything that isn't a `SetValueError` keeps propagating.
 */
export function useSetValueError() {
  const [message, setMessage] = useState<string | null>(null);
  const catcher = useCallback((error: unknown) => {
    if (!(error instanceof SetValueError)) throw error;
    setMessage(error.message);
  }, []);
  const clear = useCallback(() => setMessage(null), []);
  return { message, catcher, clear };
}

export function SetValueErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="allow-pwa-select text-sm text-red-600 dark:text-red-400">
      {message}
    </p>
  );
}
