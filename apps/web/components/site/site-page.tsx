import Link from "next/link";
import type { ReactNode } from "react";

/** The portal is the part of Jim any browser can open, so that's where signing in here leads. */
const SIGN_IN = "/login?next=/portal";
const LINK = "inline-flex min-h-11 items-center";

export const GET_JIM_CLASS =
  "press inline-flex items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground";

/** Header and footer of the public pages (/welcome, /privacy), readable without Jim installed. */
export function SitePage({ children }: { children: ReactNode }) {
  return (
    <div data-site-scroller className="allow-pwa-select min-h-0 flex-1 overflow-y-auto">
      <div
        className="mx-auto w-full max-w-[1120px] px-5 md:px-6"
        style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
      >
        <header className="flex items-center justify-between py-4">
          <Link
            href="/welcome"
            className={`${LINK} text-[28px] leading-none font-bold tracking-[-0.04em]`}
          >
            Jim
          </Link>
          <nav aria-label="Jim" className="flex items-center gap-5 font-medium">
            <Link href="/privacy" className={`${LINK} max-md:hidden`}>
              Privacy
            </Link>
            <Link href={SIGN_IN} className={LINK}>
              Sign in
            </Link>
            <Link
              href="/signup"
              data-ripple
              className={`${GET_JIM_CLASS} min-h-11 px-[18px] text-[15px]`}
            >
              Get Jim
            </Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="flex flex-col border-t border-zinc-900/[0.09] pt-4 text-[15px] text-zinc-500 md:flex-row md:items-center md:justify-between dark:border-white/10 dark:text-zinc-400">
          <p>Made by one independent developer</p>
          <nav aria-label="More" className="flex gap-6">
            <Link href="/privacy" className={LINK}>
              Privacy
            </Link>
            <a href="https://github.com/traxon99/jim" className={LINK}>
              GitHub
            </a>
            <Link href={SIGN_IN} className={LINK}>
              Sign in
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}
