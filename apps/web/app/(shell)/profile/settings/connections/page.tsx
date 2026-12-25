import { ConnectionsList } from "@/components/garmin/connections-list";
import { SettingsSubPage } from "@/components/profile/settings-sub-page";

/** Settings → Connections (issue #966): the outside services Jim is linked to. */
export default function ConnectionsPage() {
  return (
    <SettingsSubPage title="Connections">
      <ConnectionsList />
    </SettingsSubPage>
  );
}
