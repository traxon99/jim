import { type LogGuard, createLogGuard } from "@jim/core";
import { useEffect, useRef } from "react";

export { type LogGuard, createLogGuard } from "@jim/core";

/**
 * A `LogGuard` for one exercise section, released whenever `loggedSets`
 * (the section's live-query result) changes.
 */
export function useLogGuard(loggedSets: unknown): LogGuard {
  const guard = useRef<LogGuard | null>(null);
  if (!guard.current) guard.current = createLogGuard();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new sets array means the logged set has rendered.
  useEffect(() => {
    guard.current?.release();
  }, [loggedSets]);
  useEffect(() => () => guard.current?.release(), []);
  return guard.current;
}
