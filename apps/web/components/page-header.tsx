import { ChevronLeft } from "@/components/icons/solar";
import Link from "next/link";

/**
 * Classes for a button or link floating in a PageHeader. No fill behind the
 * icon (#800): several Solar icons draw their own frame, and a circle around
 * them doubled it. A soft fill shows only while pressed, and iOS's scroll-edge
 * blur keeps the icon readable over content. No backdrop blur, so the button
 * stays sharp on the phone (#720). Still 44px to tap.
 */
export const FLOATING_BUTTON =
  "press flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-transparent text-zinc-900 active:bg-zinc-200/70 dark:text-zinc-100 dark:active:bg-zinc-800/70";

/**
 * A section's small uppercase label on the grouped page (#787), with its
 * optional link or totals on the same line.
 */
export const SECTION_LABEL =
  "text-[13px] font-semibold uppercase tracking-[0.03em] text-zinc-500 dark:text-zinc-500";

/**
 * Classes for the content below a PageHeader, so every page shares the same
 * side gutter and spacing between sections (issue #313).
 */
export const PAGE_BODY = "flex w-full flex-1 flex-col gap-5 px-4 pt-2 pb-6";

/**
 * The round ‹ pill back to a page's parent. PageHeader shows it before the
 * title; pages with their own header put it above (issue #325), so every
 * pushed page has a way out in the installed PWA, which has no browser
 * chrome or swipe-back.
 */
export function BackLink({
  href,
  label,
  onClick,
}: {
  href: string;
  label: string;
  /** Handles the tap itself, e.g. a view switched in place with pushState (#980). */
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-label={`Back to ${label}`}
      data-ripple
      className={FLOATING_BUTTON}
    >
      <ChevronLeft className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
    </Link>
  );
}

/**
 * The header every top-level page shares. There's no solid bar: the title and
 * any buttons float, pinned below the status bar, over a translucent wash that
 * softens content scrolling under them. Nothing blurs behind the title and
 * buttons, so they stay sharp (#311, #313, #720, #772).
 */
export function PageHeader({
  title,
  eyebrow,
  back,
  actions,
}: {
  /** Left out on a screen that names itself in its body, like your Profile (#978). */
  title?: string;
  /** A small line above the title, like today's date on Lift (#787). */
  eyebrow?: string;
  /** Where the back button leads, shown as a pill before the title. */
  back?: {
    href: string;
    label: string;
    onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  };
  /** Buttons pinned to the right; style them with FLOATING_BUTTON. */
  actions?: React.ReactNode;
}) {
  return (
    <header className="sticky top-(--top-inset) z-10 isolate flex w-full items-center gap-3 px-4 pt-3 pb-3 text-left">
      <div aria-hidden="true" className="floating-header-backdrop" />
      {back && <BackLink href={back.href} label={back.label} onClick={back.onClick} />}
      {/* Beside actions the title keeps its width and they shrink; alone, a
          long title wraps rather than running off the edge (issue #327). */}
      {title !== undefined && (
        <div className={`${actions ? "shrink-0" : "min-w-0"} flex flex-col`}>
          {eyebrow && <span className={SECTION_LABEL}>{eyebrow}</span>}
          <h1 className="text-[34px] leading-[1.06] font-bold tracking-[-0.028em]">{title}</h1>
        </div>
      )}
      {actions && (
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{actions}</div>
      )}
    </header>
  );
}
