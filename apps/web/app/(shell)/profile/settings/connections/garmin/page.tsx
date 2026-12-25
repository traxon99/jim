import { GarminSettings } from "@/components/garmin/garmin-settings";
import { SettingsSubPage } from "@/components/profile/settings-sub-page";
import { CONNECTIONS_BACK } from "@/lib/settings/menu";
import { Suspense } from "react";

/** Settings → Connections → Garmin Connect (issue #966). */
export default function GarminSettingsPage() {
  return (
    <SettingsSubPage title="Garmin Connect" back={CONNECTIONS_BACK}>
      <Suspense>
        <GarminSettings />
      </Suspense>
    </SettingsSubPage>
  );
}
