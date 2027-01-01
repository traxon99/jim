import { IDLE_REMINDER_MINUTES, formatIdleMinutes } from "../sessions/workout-idle";

export interface WorkoutAlert {
  title: string;
  body: string;
}

/** What the workout notifications say, whichever way each client delivers them. */
export const REST_COMPLETE_ALERT: WorkoutAlert = {
  title: "Rest complete",
  body: "Time for your next set.",
};

export const IDLE_WORKOUT_ALERT: WorkoutAlert = {
  title: "Still working out?",
  body: `Nothing logged for ${formatIdleMinutes(IDLE_REMINDER_MINUTES)}. Open Jim to finish your workout.`,
};

export function workoutEndedAlert(autoEndMinutes: number): WorkoutAlert {
  return {
    title: "Workout ended",
    body: `No activity for ${formatIdleMinutes(autoEndMinutes)}, so Jim ended your workout.`,
  };
}
