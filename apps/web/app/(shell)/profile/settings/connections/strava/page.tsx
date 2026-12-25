import { SettingsSubPage } from "@/components/profile/settings-sub-page";
import { StravaSection } from "@/components/profile/strava-section";
import { CONNECTIONS_BACK } from "@/lib/settings/menu";
import { Suspense } from "react";

/** Settings → Connections → Strava (issues #836, #966). */
export default function StravaSettingsPage() {
  return (
    <SettingsSubPage title="Strava" back={CONNECTIONS_BACK}>
      <Suspense>
        <StravaSection />
      </Suspense>
    </SettingsSubPage>
  );
}
