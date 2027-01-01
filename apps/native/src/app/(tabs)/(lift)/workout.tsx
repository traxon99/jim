import { ActiveWorkout } from "@/components/workout/active-workout";
import { activeSession, useSessions } from "@/lib/workout/sessions";

export default function Workout() {
  const session = activeSession(useSessions());
  return session ? <ActiveWorkout key={session.id} session={session} /> : null;
}
