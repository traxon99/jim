import { X } from "@/components/icons/solar";

/** The round X in a bottom sheet's corner. */
export function SheetClose({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClick}
      className="press -m-[5px] flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
    >
      <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-zinc-900/[0.07] text-zinc-500 dark:bg-white/[0.12] dark:text-zinc-400">
        <X className="h-[17px] w-[17px]" aria-hidden="true" />
      </span>
    </button>
  );
}
