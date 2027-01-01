import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** Now, as of the last time the app came forward: iOS resumes it days later with old state (#523). */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setToday(new Date());
    });
    return () => subscription.remove();
  }, []);
  return today;
}
