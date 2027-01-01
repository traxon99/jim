import { type Progression, dayKey } from "@jim/core";
import { useLive } from "../db/use-live";
import { useToday } from "../use-today";
import { PROGRESSION_TOPICS, loadProgression } from "./progression";

/**
 * PRP's and the rules' calls. They only read finished workouts, so logging a
 * set doesn't re-read years of history: a workout starting or ending does, or
 * a pull bringing something new.
 */
export function useProgression(): Progression | undefined {
  const today = useToday();
  return useLive(PROGRESSION_TOPICS, (store) => loadProgression(store, today), dayKey(today));
}
