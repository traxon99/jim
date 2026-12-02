"use client";

import { ChevronDown } from "@/components/icons/solar";
import type { SetRow } from "@/lib/db/schema";
import { SET_KINDS, type SetKind, setKindLabel } from "@/lib/sessions/set-kinds";
import { useEffect, useRef, useState } from "react";

/** A calibration set's label (issue #912), under its number and in the menu. */
const CALIBRATION_LABEL = "Calibrate";

interface Props {
  /** The set's number, or "W" for a warm-up (see `setNumberLabels`). */
  label: string;
  kind: SetRow["kind"];
  onChange: (kind: SetKind) => void;
  /**
   * Given for a logged set: deleting lives here, behind a deliberate
   * two-tap gesture, rather than where the Log ✓ was (issue #318).
   */
  onDelete?: () => void;
  large?: boolean;
  /**
   * False when Settings → Advanced has set types off (issue #640): the menu
   * keeps only Delete, and a row with nothing to delete shows a plain label.
   */
  showKinds?: boolean;
  /** A calibration set PRP asks for or the lifter marked (issue #912): labelled under the number. */
  calibration?: boolean;
  /** Given on a PRP lift's working set: the menu can mark or unmark it as a calibration set. */
  onToggleCalibration?: () => void;
}

/**
 * Set #N, opened into a menu for picking its type (issue #161) — replaces the
 * old always-visible "Kind" column/field. Warm-ups show a yellow W instead of
 * a number (issue #220).
 */
export function SetKindMenu({
  label,
  kind,
  onChange,
  onDelete,
  large = false,
  showKinds = true,
  calibration = false,
  onToggleCalibration,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const isWarmup = kind === "warmup";
  // The W already says "warm-up"; other non-working kinds get a subtitle.
  const subtitle =
    calibration && !isWarmup
      ? CALIBRATION_LABEL
      : kind !== "working" && !isWarmup
        ? setKindLabel(kind)
        : null;
  const warmupClass = "font-bold text-amber-500 dark:text-amber-400";
  const hasMenu = showKinds || onDelete !== undefined || onToggleCalibration !== undefined;
  const chevron = hasMenu ? (
    <ChevronDown className={large ? "h-3.5 w-3.5" : "h-3 w-3"} strokeWidth={2} aria-hidden="true" />
  ) : null;
  const triggerClass = large
    ? "flex items-center gap-1 text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
    : "flex min-h-11 flex-col items-start justify-center gap-0 rounded px-0.5 py-0.5 text-xs font-medium text-zinc-500 dark:text-zinc-500";
  const triggerContent = large ? (
    <>
      {isWarmup ? (
        <span className={warmupClass}>Warm-up</span>
      ) : (
        <span>
          Set {label}
          {subtitle ? ` · ${subtitle}` : ""}
        </span>
      )}
      {chevron}
    </>
  ) : (
    <>
      <span
        className={`flex items-center gap-0.5 ${isWarmup ? warmupClass : ""}`}
        aria-label={isWarmup ? "Warm-up set" : `Set ${label}`}
      >
        {label}
        {chevron}
      </span>
      {subtitle && (
        <span className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">{subtitle}</span>
      )}
    </>
  );

  if (!hasMenu) {
    return (
      <div className="relative inline-block text-left">
        <div className={triggerClass}>{triggerContent}</div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={triggerClass}
      >
        {triggerContent}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-10 mt-1 flex min-w-28 flex-col overflow-hidden rounded-md border border-zinc-200 bg-white py-1 shadow-md dark:border-zinc-700 dark:bg-zinc-900"
        >
          {showKinds &&
            SET_KINDS.map((option) => (
              <button
                key={option}
                type="button"
                role="menuitemradio"
                aria-checked={option === kind}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className={
                  option === kind
                    ? "min-h-11 px-3 py-2 text-left text-sm font-medium text-accent"
                    : "min-h-11 px-3 py-2 text-left text-sm text-zinc-700 dark:text-zinc-300"
                }
              >
                {setKindLabel(option)}
              </button>
            ))}
          {onToggleCalibration && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={calibration}
              onClick={() => {
                onToggleCalibration();
                setOpen(false);
              }}
              className={`${showKinds ? "mt-1 border-t border-zinc-200 dark:border-zinc-700" : ""} ${
                calibration
                  ? "min-h-11 px-3 py-2 text-left text-sm font-medium text-accent"
                  : "min-h-11 px-3 py-2 text-left text-sm text-zinc-700 dark:text-zinc-300"
              }`}
            >
              {CALIBRATION_LABEL}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onDelete();
              }}
              className={`${showKinds || onToggleCalibration ? "mt-1 border-t border-zinc-200 dark:border-zinc-700" : ""} min-h-11 px-3 py-2 text-left text-sm text-red-600 dark:text-red-500`}
            >
              Delete set
            </button>
          )}
        </div>
      )}
    </div>
  );
}
