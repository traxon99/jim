import { type LogGuard, createLogGuard } from "@jim/core";
import { useEffect, useState } from "react";

/** Keeps a double tap on Log from logging twice; the next log waits until `sets` shows this one. */
export function useLogGuard(sets: unknown): LogGuard {
  const [guard] = useState(() => createLogGuard());
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `sets` is the signal.
  useEffect(() => guard.release(), [guard, sets]);
  return guard;
}
