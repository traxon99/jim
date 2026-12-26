"use client";

import { CARDIO_SPORT_ICON } from "@/components/cardio/cardio-sport";
import { FloatingCard } from "@/components/floating-card";
import { PersonalKeyCard } from "@/components/garmin/personal-key-card";
import { SheetClose } from "@/components/garmin/sheet-close";
import {
  ChevronRight,
  HeartPulse,
  type IconComponent,
  Moon,
  RotateCw,
  Running,
  Scale,
  Sparkles,
} from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { IconTile, SETTINGS_GROUP, SETTINGS_ROW } from "@/components/profile/settings-rows";
import { SkeletonBlock } from "@/components/skeleton";
import { SWITCH_CLASS } from "@/components/switch-class";
import { timeAgo } from "@/lib/friends/post-media";
import {
  type GarminConnectionInfo,
  type GarminSwitches,
  disconnectGarmin,
  saveGarminSwitches,
} from "@/lib/garmin/client-api";
import {
  patchGarminConnection,
  refreshGarminActivities,
  refreshGarminConnection,
  refreshGarminReadiness,
  syncGarmin,
  syncGarminAfterChange,
  useGarminConnection,
  useGarminSyncing,
} from "@/lib/garmin/use-garmin";
import { GARMIN_CARDIO_KINDS, GARMIN_KIND_LABELS, garminSource } from "@jim/core";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useRef, useState } from "react";

const RESULT_MESSAGES: Record<string, string> = {
  denied: "Garmin Connect wasn't connected.",
  error: "Couldn't connect Garmin. Try again.",
  taken: "That Garmin account is connected to another Jim account.",
};

const PAGE_BUTTON =
  "press flex min-h-13 w-full items-center justify-center rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground";

/** The one action on a signed-out device card. */
const CARD_BUTTON =
  "press flex min-h-11 items-center justify-center rounded-control bg-accent px-4 text-[15px] font-semibold text-accent-foreground";

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
      {children}
    </p>
  );
}

/** Saves switches as they're flipped, putting them back if that fails. */
function useSwitches(connection: GarminConnectionInfo) {
  const [error, setError] = useState<string | null>(null);
  async function save(next: GarminSwitches) {
    const before = Object.fromEntries(
      Object.keys(next).map((key) => [key, connection[key as keyof GarminSwitches]]),
    ) as GarminSwitches;
    setError(null);
    patchGarminConnection(next);
    const saved = await saveGarminSwitches(next);
    if (!saved.ok) {
      patchGarminConnection(before);
      setError(saved.error);
    } else {
      if (next.readiness) void refreshGarminReadiness();
      if (connection.viaKey) void syncGarminAfterChange();
    }
  }
  return { error, save };
}

function SwitchRow({
  icon,
  tile,
  label,
  checked,
  onChange,
}: {
  icon: IconComponent;
  tile: string;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className={SETTINGS_ROW}>
      <IconTile icon={icon} className={tile} />
      <span className="min-w-0 flex-1 font-medium">{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className={SWITCH_CLASS}
      />
    </label>
  );
}

/** The Garmin device (or account) and how fresh its data is. */
function DeviceCard({
  title,
  sub,
  warning = false,
  end,
  children,
}: {
  title: string;
  sub: string;
  warning?: boolean;
  end?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="surface flex w-full flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-control bg-zinc-800 text-white dark:bg-zinc-700"
        >
          <HeartPulse className="h-[26px] w-[26px]" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] leading-tight font-bold tracking-[-0.01em]">
            {title}
          </h2>
          <p
            aria-live="polite"
            className={`text-sm ${
              warning
                ? "font-semibold text-orange-700 dark:text-orange-300"
                : "text-zinc-500 dark:text-zinc-400"
            }`}
          >
            {sub}
          </p>
        </div>
        {end}
      </div>
      {children}
    </div>
  );
}

function RefreshButton({ viaKey, onResult }: { viaKey: boolean; onResult: (ok: boolean) => void }) {
  const [refreshing, setBusy] = useState(false);
  const syncing = useGarminSyncing();
  const busy = refreshing || syncing;
  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      onResult(viaKey ? (await syncGarmin(true)) !== "failed" : await refreshGarminConnection());
    } catch {
      onResult(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void refresh()}
      aria-label="Refresh"
      aria-busy={busy}
      className="press -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
    >
      <RotateCw
        className={`h-[22px] w-[22px] ${busy ? "motion-safe:animate-spin" : ""}`}
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </button>
  );
}

function DisconnectSheet({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State lands a render late; a ref stops a double tap sending two (#491).
  const running = useRef(false);

  async function disconnect(deleteData: boolean, close: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await disconnectGarmin(deleteData);
      if (!done.ok) {
        setError(done.error);
        return;
      }
      await Promise.all([refreshGarminConnection(), refreshGarminActivities()]);
      close();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <FloatingCard labelledBy="garmin-disconnect-title" onClose={onClose} anchor="bottom">
      {(close) => (
        <div className="flex touch-none flex-col gap-2.5 p-[18px]">
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <h2
              id="garmin-disconnect-title"
              className="text-[22px] leading-tight font-bold tracking-[-0.02em]"
            >
              Disconnect Garmin Connect?
            </h2>
            <SheetClose onClick={close} />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void disconnect(false, close)}
            className="press min-h-13 rounded-full bg-zinc-900/[0.07] px-4 text-[17px] font-semibold disabled:opacity-50 dark:bg-white/[0.12]"
          >
            Disconnect, keep data
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void disconnect(true, close)}
            className="press min-h-13 rounded-full bg-red-600 px-4 text-[17px] font-semibold text-white disabled:opacity-50"
          >
            Disconnect and delete data
          </button>
          {error && <ErrorText>{error}</ErrorText>}
        </div>
      )}
    </FloatingCard>
  );
}

function DisconnectRow() {
  const [asking, setAsking] = useState(false);
  const close = useCallback(() => setAsking(false), []);
  return (
    <>
      <div className={SETTINGS_GROUP}>
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="min-h-12 w-full px-4 py-3 text-base font-semibold text-red-600 dark:text-red-400"
        >
          Disconnect
        </button>
      </div>
      {asking && <DisconnectSheet onClose={close} />}
    </>
  );
}

const OFFERS: readonly { icon: IconComponent; tile: string; title: string; sub: string }[] = [
  {
    icon: HeartPulse,
    tile: "bg-rose-600",
    title: "Workout heart rate",
    sub: "Heart rate, calories",
  },
  {
    icon: Moon,
    tile: "bg-indigo-600",
    title: "Readiness",
    sub: "Sleep, HRV, resting heart rate, Body Battery",
  },
  { icon: Running, tile: "bg-cyan-600", title: "Cardio", sub: "Runs, rides, swims and more" },
  {
    icon: Scale,
    tile: "bg-teal-600",
    title: "Bodyweight",
    sub: "Weigh-ins from a Garmin scale",
  },
];

/** Opens the card that takes a personal API key. */
function KeyButton({ label, className }: { label: string; className: string }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {label}
      </button>
      {open && <PersonalKeyCard onClose={close} />}
    </>
  );
}

const PAGE_BUTTON_QUIET =
  "press min-h-13 w-full rounded-full bg-zinc-900/[0.07] px-4 text-[17px] font-semibold dark:bg-white/[0.12]";

/**
 * Before connecting: what Garmin sends, then the ways in: Garmin's own
 * sign-in once this server has a Garmin app, and a personal API key (#972).
 */
function ConnectOffer({ connection }: { connection: GarminConnectionInfo }) {
  return (
    <>
      <section className="flex w-full flex-col gap-2">
        <h2 className={`px-1 ${SECTION_LABEL}`}>From Garmin Connect</h2>
        <ul className={SETTINGS_GROUP}>
          {OFFERS.map((offer) => (
            <li key={offer.title} className={`${SETTINGS_ROW} min-h-14`}>
              <IconTile icon={offer.icon} className={offer.tile} />
              <span className="flex min-w-0 flex-1 flex-col font-medium">
                {offer.title}
                <span className="text-sm font-normal text-zinc-500 dark:text-zinc-400">
                  {offer.sub}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex w-full flex-col gap-2.5">
        {connection.configured && (
          <a href="/api/garmin/connect" data-ripple className={PAGE_BUTTON}>
            Continue to Garmin Connect
          </a>
        )}
        {connection.keyAvailable && (
          <KeyButton
            label="Use a personal API key"
            className={connection.configured ? PAGE_BUTTON_QUIET : PAGE_BUTTON}
          />
        )}
      </div>
    </>
  );
}

function Connected({ connection }: { connection: GarminConnectionInfo }) {
  const { error, save } = useSwitches(connection);
  const cardio = connection.cardioKinds.length;
  const [refreshed, setRefreshed] = useState(true);
  const syncing = useGarminSyncing();
  return (
    <>
      <DeviceCard
        title={connection.deviceName ? garminSource(connection.deviceName) : "Garmin Connect"}
        sub={
          refreshed
            ? connection.lastDataAt
              ? `Synced ${timeAgo(connection.lastDataAt)}`
              : syncing
                ? "Syncing…"
                : "Connected"
            : "Couldn’t refresh"
        }
        warning={!refreshed}
        end={<RefreshButton viaKey={connection.viaKey} onResult={setRefreshed} />}
      />
      <div className={SETTINGS_GROUP}>
        <SwitchRow
          icon={HeartPulse}
          tile="bg-rose-600"
          label="Workout heart rate"
          checked={connection.workoutHeartRate}
          onChange={(workoutHeartRate) => void save({ workoutHeartRate })}
        />
        <SwitchRow
          icon={Moon}
          tile="bg-indigo-600"
          label="Readiness"
          checked={connection.readiness}
          onChange={(readiness) => void save({ readiness })}
        />
        <Link
          href="/profile/settings/connections/garmin/cardio"
          data-ripple
          className={SETTINGS_ROW}
        >
          <IconTile icon={Running} className="bg-cyan-600" />
          <span className="min-w-0 flex-1 font-medium">Cardio</span>
          <span className="text-[15px] text-zinc-500 tabular-nums dark:text-zinc-400">
            {cardio === 0 ? "Off" : `${cardio} type${cardio === 1 ? "" : "s"}`}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
        </Link>
        <SwitchRow
          icon={Scale}
          tile="bg-teal-600"
          label="Bodyweight"
          checked={connection.bodyweight}
          onChange={(bodyweight) => void save({ bodyweight })}
        />
      </div>
      <div className={SETTINGS_GROUP}>
        <SwitchRow
          icon={Sparkles}
          tile="bg-violet-600"
          label="Share Garmin data with Claude"
          checked={connection.shareWithClaude}
          onChange={(shareWithClaude) => void save({ shareWithClaude })}
        />
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <DisconnectRow />
    </>
  );
}

function SettingsSkeleton() {
  return (
    <div aria-busy="true" className="skeleton-delayed flex w-full flex-col gap-5">
      <p className="sr-only">Loading…</p>
      <SkeletonBlock className="h-20 w-full rounded-card" />
      <SkeletonBlock className="h-48 w-full rounded-card" />
    </div>
  );
}

function LoadError({ error }: { error: string }) {
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <ErrorText>{error}</ErrorText>
      <button
        type="button"
        onClick={() => void refreshGarminConnection()}
        className="press min-h-11 rounded-full bg-zinc-900/[0.07] px-5 text-[15px] font-semibold dark:bg-white/[0.12]"
      >
        Try again
      </button>
    </div>
  );
}

/** Settings → Connections → Garmin Connect (issue #966). */
export function GarminSettings() {
  const load = useGarminConnection();
  const result = useSearchParams().get("garmin");

  if (load.status === "loading") return <SettingsSkeleton />;
  if (load.status === "error") return <LoadError error={load.error} />;
  const connection = load.value;
  if (connection.connected) return <Connected connection={connection} />;
  const failure = result ? RESULT_MESSAGES[result] : undefined;
  if (!connection.configured && !connection.keyAvailable && !connection.signedOutAt) {
    return (
      <p className="w-full px-1 text-[15px] text-zinc-600 dark:text-zinc-400">
        Garmin Connect isn't set up for this version of Jim yet.
      </p>
    );
  }
  return (
    <>
      {connection.signedOutAt ? (
        <>
          <DeviceCard
            title="Garmin Connect"
            sub={`Signed out ${new Date(connection.signedOutAt).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })}`}
            warning
          >
            {connection.viaKey ? (
              connection.keyAvailable && (
                <KeyButton label="Enter a new key" className={CARD_BUTTON} />
              )
            ) : (
              <a href="/api/garmin/connect" data-ripple className={CARD_BUTTON}>
                Reconnect
              </a>
            )}
          </DeviceCard>
          <DisconnectRow />
        </>
      ) : (
        <ConnectOffer connection={connection} />
      )}
      {failure && <ErrorText>{failure}</ErrorText>}
    </>
  );
}

/** Which kinds of Garmin cardio land in History. */
export function GarminCardioSettings() {
  const load = useGarminConnection();
  if (load.status === "loading") return <SettingsSkeleton />;
  if (load.status === "error") return <LoadError error={load.error} />;
  if (!load.value.connected) return <ConnectOffer connection={load.value} />;
  return <CardioSwitches connection={load.value} />;
}

function CardioSwitches({ connection }: { connection: GarminConnectionInfo }) {
  const { error, save } = useSwitches(connection);
  const on = new Set(connection.cardioKinds);
  return (
    <>
      <div className={SETTINGS_GROUP}>
        {GARMIN_CARDIO_KINDS.map((kind) => (
          <SwitchRow
            key={kind}
            icon={CARDIO_SPORT_ICON[kind]}
            tile="bg-cyan-600"
            label={GARMIN_KIND_LABELS[kind]}
            checked={on.has(kind)}
            onChange={(checked) =>
              void save({
                cardioKinds: GARMIN_CARDIO_KINDS.filter((other) =>
                  other === kind ? checked : on.has(other),
                ),
              })
            }
          />
        ))}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}
