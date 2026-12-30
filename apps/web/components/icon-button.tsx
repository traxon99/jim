import { Check, X } from "@/components/icons/solar";

/**
 * The ✕ that closes a sheet, card or overlay (#1026), in place of a Cancel,
 * Close or Done word button. A soft 30px disc inside a 44px tap target, like
 * iOS 26's sheet close button; the negative margin keeps the header row as
 * tall as its title.
 */
export function CloseButton({
  onClick,
  label = "Close",
  disabled,
  flush = false,
  className = "",
}: {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
  /** Drop the negative margin, for a slot that already sizes the 44px target (a grid cell). */
  flush?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`press ${flush ? "" : "-m-2"} flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50 ${className}`}
    >
      <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-zinc-900/[0.06] text-zinc-600 dark:bg-white/10 dark:text-zinc-300">
        <X className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
      </span>
    </button>
  );
}

/** The round accent ✓ that finishes a full-screen editor or sheet (#1026), in place of Done. */
export function DoneButton({
  onClick,
  label = "Done",
  className = "",
}: {
  onClick: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground ${className}`}
    >
      <Check className="h-5 w-5" strokeWidth={2.25} aria-hidden="true" />
    </button>
  );
}
