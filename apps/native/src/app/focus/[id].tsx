import { FocusView } from "@/components/workout/focus-view";
import { useLive } from "@/lib/db/use-live";
import { workoutStore } from "@/lib/workout/store";
import { useLocalSearchParams } from "expo-router";

export default function Focus() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const session = useLive(["sessions"], (store) => workoutStore(store).get("sessions", id), id);
  return session ? <FocusView session={session} /> : null;
}
