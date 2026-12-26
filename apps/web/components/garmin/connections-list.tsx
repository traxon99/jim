"use client";

import { ChevronRight, HeartPulse, type IconComponent, Upload } from "@/components/icons/solar";
import { IconTile, SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { type Load, useGarminConnection } from "@/lib/garmin/use-garmin";
import { useStravaConnection } from "@/lib/strava/use-strava";
import { garminSource } from "@jim/core";
import Link from "next/link";

function ConnectionRow({
  href,
  icon,
  tile,
  title,
  sub,
  value,
}: {
  href: string;
  icon: IconComponent;
  tile: string;
  title: string;
  sub: string | null;
  value: string | null;
}) {
  return (
    <li>
      <Link href={href} data-ripple className={`${SETTINGS_ROW} min-h-14`}>
        <IconTile icon={icon} className={tile} />
        <span className="flex min-w-0 flex-1 flex-col font-medium">
          {title}
          {sub && (
            <span className="truncate text-sm font-normal text-zinc-500 dark:text-zinc-400">
              {sub}
            </span>
          )}
        </span>
        {value && <span className="shrink-0 text-[15px] font-semibold">{value}</span>}
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
      </Link>
    </li>
  );
}

/** What a row says once its connection is known: "Connect", or nothing while it isn't. */
function connectLabel(load: Load<{ configured: boolean; connected: boolean }>): string | null {
  return load.status === "ready" && load.value.configured && !load.value.connected
    ? "Connect"
    : null;
}

/** Settings → Connections (issue #966): the services Jim is linked to. */
export function ConnectionsList() {
  const { load: strava } = useStravaConnection();
  const garmin = useGarminConnection();
  const signedOut =
    garmin.status === "ready" && !garmin.value.connected && garmin.value.signedOutAt !== null;
  return (
    <ul className={SETTINGS_GROUP}>
      <ConnectionRow
        href="/profile/settings/connections/strava"
        icon={Upload}
        tile="bg-orange-600"
        title="Strava"
        sub={strava.status === "ready" && strava.connected ? strava.athleteName : null}
        value={connectLabel(
          strava.status === "ready" ? { status: "ready", value: strava } : { status: "loading" },
        )}
      />
      <ConnectionRow
        href="/profile/settings/connections/garmin"
        icon={HeartPulse}
        tile="bg-zinc-800 dark:bg-zinc-700"
        title="Garmin Connect"
        sub={
          garmin.status === "ready" && garmin.value.connected && garmin.value.deviceName
            ? garminSource(garmin.value.deviceName)
            : null
        }
        value={
          signedOut
            ? "Reconnect"
            : connectLabel(
                garmin.status === "ready"
                  ? {
                      status: "ready",
                      value: {
                        configured: garmin.value.configured || garmin.value.keyAvailable,
                        connected: garmin.value.connected,
                      },
                    }
                  : garmin,
              )
        }
      />
    </ul>
  );
}
