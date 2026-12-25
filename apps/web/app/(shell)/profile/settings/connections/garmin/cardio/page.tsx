import { GarminCardioSettings } from "@/components/garmin/garmin-settings";
import { SettingsSubPage } from "@/components/profile/settings-sub-page";

/** Settings → Connections → Garmin Connect → Cardio (issue #966). */
export default function GarminCardioPage() {
  return (
    <SettingsSubPage
      title="Cardio"
      back={{ href: "/profile/settings/connections/garmin", label: "Garmin Connect" }}
    >
      <GarminCardioSettings />
    </SettingsSubPage>
  );
}
