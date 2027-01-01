import { TabStack } from "@/components/tab-stack";
import { useLive } from "@/lib/db/use-live";
import type { SessionRow } from "@/lib/rows";
import { SessionsContext, activeSession } from "@/lib/workout/sessions";
import { Stack } from "expo-router";

/** The workout in progress while there is one, else the ways to start one. */
export default function LiftLayout() {
  const sessions = useLive(["sessions"], (store) => store.all<SessionRow>("sessions"));
  if (!sessions) return null;
  const lifting = activeSession(sessions) !== undefined;
  return (
    <SessionsContext.Provider value={sessions}>
      <TabStack title="Lift" showIndex={!lifting}>
        <Stack.Protected guard={lifting}>
          <Stack.Screen name="workout" options={{ title: "", animation: "fade" }} />
        </Stack.Protected>
      </TabStack>
    </SessionsContext.Provider>
  );
}
