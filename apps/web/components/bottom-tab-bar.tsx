"use client";

import { SHELL_SCROLLER_ATTRIBUTE } from "@/components/shell-scroller";
import { TabIcon, type TabIconName } from "@/components/tab-icon";
import { refreshFriendsHomeIfStale, usePrefetchFriendsHome } from "@/lib/friends/use-friends-home";
import { BASE_TABS, type BarTab, isTabActive } from "@/lib/navigation/tabs";
import { useHideTabBarForKeyboard } from "@/lib/pwa/use-keyboard-open";
import { useHasActiveSession } from "@/lib/sessions/use-active-session";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

// Four tabs (#783): Exercises moved into Plan, Home became Friends.
// Solar icons, outline when idle and filled duotone when current (#788).
const TABS: readonly { href: BarTab; label: string; icon: TabIconName }[] = [
  { href: "/workout", label: "Lift", icon: "lift" },
  { href: "/routines", label: "Plan", icon: "plan" },
  { href: "/history", label: "History", icon: "history" },
  { href: "/home", label: "Friends", icon: "friends" },
];

export function BottomTabBar({ syncStatus }: { syncStatus?: ReactNode }) {
  const pathname = usePathname();
  const hasActiveSession = useHasActiveSession();
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const hiddenForKeyboard = useHideTabBarForKeyboard();
  // Friends is server data; have it ready before the tab is first opened (#954).
  usePrefetchFriendsHome();

  // One lens slides to the current tab (#944). Track where it last sat so a
  // longer trip runs a little longer, and count moves so the stretch replays
  // on each change but not on first paint.
  const activeIndex = TABS.findIndex(({ href }) => isTabActive(href, pathname));
  const [lens, setLens] = useState({ at: Math.max(activeIndex, 0), from: -1, moves: 0 });
  if (activeIndex >= 0 && activeIndex !== lens.at) {
    setLens({ at: activeIndex, from: lens.at, moves: lens.moves + 1 });
  }
  const distance = lens.from >= 0 ? Math.abs(lens.at - lens.from) : 0;
  const lensMs = 300 + 40 * Math.max(0, distance - 1);
  const boldDelayMs = distance > 0 ? Math.round(lensMs * 0.55) : 0;

  // The bar floats over the shell's scroller rather than sitting below it, so
  // publish its height for the scroller to clear. The floating workout timers
  // sit just above the pill itself, over the sync slot, and drop to the bottom
  // edge while the pill is hidden for the keyboard (#729).
  useEffect(() => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return;
    const root = document.documentElement;
    const publish = () => {
      const barRect = bar.getBoundingClientRect();
      root.style.setProperty("--tab-bar-height", `${barRect.height}px`);
      const pillHeight = hiddenForKeyboard ? 0 : barRect.bottom - pill.getBoundingClientRect().top;
      root.style.setProperty("--tab-pill-height", `${pillHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--tab-bar-height");
      root.style.removeProperty("--tab-pill-height");
    };
  }, [hiddenForKeyboard]);

  return (
    // A floating Liquid Glass pill: the outer strip only positions it, and
    // lets taps in the gap around the pill fall through to the page. While an
    // input holds the keyboard it fades out rather than unmounting, so its
    // measured height (and the content padding under it) doesn't jump (#729).
    <div
      ref={barRef}
      aria-hidden={hiddenForKeyboard || undefined}
      className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 transition-[opacity,visibility] duration-150 ${
        hiddenForKeyboard ? "invisible opacity-0" : ""
      }`}
      style={{
        paddingLeft: "max(12px, env(safe-area-inset-left))",
        paddingRight: "max(12px, env(safe-area-inset-right))",
        paddingBottom: "max(10px, min(env(safe-area-inset-bottom), 22px))",
      }}
    >
      {/* Reserve the tallest sync row, including its 44px retry target.
          Keep it above the glass pill, clear of the rest timer and workout (#679).
          A floating workout timer takes this spot, so the row lifts above it
          (tab-bar-sync-slot in globals.css, #729). */}
      <div className="tab-bar-sync-slot flex h-13 shrink-0 [&>*]:pointer-events-auto items-center justify-center [&>output]:rounded-full [&>output]:bg-white dark:[&>output]:bg-zinc-950">
        {syncStatus}
      </div>
      <div
        ref={pillRef}
        className="tab-bar-glass pointer-events-auto mx-auto max-w-md rounded-[2rem] p-1.5"
      >
        <nav className="relative flex gap-1">
          <span
            aria-hidden="true"
            className="tab-lens pointer-events-none absolute inset-y-0 left-0"
            style={
              {
                width: "calc((100% - 12px) / 4)",
                transform: `translateX(calc(${lens.at} * (100% + 4px)))`,
                opacity: activeIndex >= 0 ? 1 : 0,
                "--lens-ms": `${lensMs}ms`,
              } as CSSProperties
            }
          >
            <span
              key={lens.moves}
              data-moving={distance > 0}
              className="tab-lens-shape tab-bar-glass-active block h-full w-full rounded-full"
            />
          </span>
          {TABS.map(({ href, label, icon }, index) => {
            const active = index === activeIndex;
            const showActiveSessionDot = href === "/workout" && hasActiveSession;
            return (
              <Link
                key={href}
                href={href}
                // On a tab, switching is a pushState (below), so prefetching
                // each tab's page only cost a server render per tab at boot.
                prefetch={isBaseTabPath(pathname) ? false : undefined}
                aria-current={active ? "page" : undefined}
                // A finger on Friends starts its request before the tap lands.
                onPointerDown={
                  href === "/home" ? () => void refreshFriendsHomeIfStale() : undefined
                }
                onClick={(event) => {
                  if (pathname !== href) {
                    // Every tab is already mounted (TabbedShell) and its
                    // page renders nothing, so a router navigation only
                    // waited a server round trip to flip which one shows.
                    // Changing the URL in place switches at once; Next keeps
                    // usePathname and Back in step with it (#954).
                    if (isPlainClick(event) && isBaseTabPath(pathname)) {
                      event.preventDefault();
                      window.history.pushState(null, "", href);
                    }
                    return;
                  }
                  // Tapping the tab you're already on scrolls it to the top,
                  // as in every iOS app (#666).
                  document
                    .querySelector(`[${SHELL_SCROLLER_ATTRIBUTE}]`)
                    ?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                data-ripple
                className={`tab-label relative flex min-h-11 flex-1 flex-col items-center justify-center gap-1 rounded-full py-1.5 text-[10px] font-medium leading-none ${
                  active ? "text-accent" : "text-zinc-600 dark:text-zinc-300"
                }`}
              >
                <span className="relative">
                  <TabIcon
                    name={icon}
                    active={active}
                    boldDelayMs={boldDelayMs}
                    className="h-6 w-6"
                  />
                  {showActiveSessionDot && (
                    <span
                      className="workout-indicator-dot absolute -right-1 -top-1 h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400"
                      aria-hidden="true"
                    />
                  )}
                </span>
                {label}
                {showActiveSessionDot && <span className="sr-only"> (workout in progress)</span>}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

function isBaseTabPath(pathname: string): boolean {
  return (BASE_TABS as readonly string[]).includes(pathname);
}

/** A tap or left click with no modifier, which would open a new tab or window. */
function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
