import { BottomTabBar } from "@/components/bottom-tab-bar";
import { LiveCardioEngine } from "@/components/cardio/live-cardio-engine";
import { ExercisesList } from "@/components/exercises/exercises-list";
import { HistoryHome } from "@/components/history/history-home";
import { HomeScreen } from "@/components/home/home-screen";
import { NightBeforeWatcher } from "@/components/night-before-watcher";
import { ResetNotice } from "@/components/reset-notice";
import { RoutinesList } from "@/components/routines/routines-list";
import { SetupGate } from "@/components/setup/setup-gate";
import { ShellScroller } from "@/components/shell-scroller";
import { SyncEngineBoot } from "@/components/sync-engine-boot";
import { SyncStatusIndicator } from "@/components/sync-status-indicator";
import { TabbedShell } from "@/components/tabbed-shell";
import { WorkoutHome } from "@/components/workout/workout-home";
import { WorkoutIdleWatcher } from "@/components/workout/workout-idle-watcher";
import { createClient } from "@/lib/supabase/server";

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims.sub;

  // Signed out, proxy.ts only lets through a share link's read-only page
  // (issue #638): no tabs, tab bar or sync engine, just the page.
  if (!userId) {
    return (
      <div
        data-edge-to-edge
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-clip overflow-y-auto"
        style={{
          paddingTop: "var(--top-inset)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {children}
      </div>
    );
  }

  const tabs = {
    workout: <WorkoutHome userId={userId} />,
    routines: <RoutinesList userId={userId} />,
    history: <HistoryHome userId={userId} />,
    exercises: <ExercisesList userId={userId} />,
    home: <HomeScreen />,
  };

  return (
    // data-edge-to-edge drops body's safe-area padding (globals.css): the
    // scroller below starts at the very top of the screen, so content scrolls
    // up under the status bar scrim instead of into a solid band (issue #305).
    <div data-edge-to-edge className="relative flex min-h-0 flex-1 flex-col">
      <SyncEngineBoot />
      <WorkoutIdleWatcher />
      <LiveCardioEngine />
      <NightBeforeWatcher />
      <SetupGate />
      <ShellScroller>
        {/* The tab bar floats over the bottom of this scroller (content blurs
            under it), so pad by its measured height to keep the last row
            reachable. Capped in width so a wide window keeps each set
            near its Log button (#988). */}
        <div
          className="mx-auto flex w-full max-w-2xl min-w-0 flex-1 flex-col"
          style={{
            paddingTop: "var(--top-inset)",
            paddingBottom: "calc(var(--tab-bar-height, 0px) + var(--floating-timer-height, 0px))",
          }}
        >
          <TabbedShell {...tabs}>{children}</TabbedShell>
        </div>
      </ShellScroller>
      <BottomTabBar
        syncStatus={
          <>
            <ResetNotice />
            <SyncStatusIndicator />
          </>
        }
      />
    </div>
  );
}
