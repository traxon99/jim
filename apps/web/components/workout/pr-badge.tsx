import type { PrWindowDays } from "@jim/core";
import type { CSSProperties } from "react";

/**
 * The personal-record mark on a logged set: a small brushed-metal plate with
 * its name stamped into it. Pure CSS so it stays crisp at any size and needs
 * no image asset. Gold "PR" is an all-time PR; 30, 60 and 90 day PRs (issue
 * #1038) are bronze, silver and gold plates stamped "30D", "60D", "90D".
 */
type Metal = "gold" | "silver" | "bronze";

const GRAIN =
  "repeating-linear-gradient(90deg, rgba(255,255,255,0.10) 0 1px, rgba(0,0,0,0.06) 1px 2px)";

const METALS: Record<Metal, CSSProperties> = {
  gold: {
    backgroundImage: `${GRAIN}, linear-gradient(160deg, #fff3b0 0%, #f2c94c 28%, #c8961e 55%, #f5d76e 78%, #a8761a 100%)`,
    boxShadow:
      "inset 0 1px 0 rgba(255,255,255,0.75), inset 0 -1px 0 rgba(100,64,0,0.45), 0 0 0 0.5px rgba(90,60,0,0.7), 0 1px 1.5px rgba(0,0,0,0.35)",
    color: "#6b4a06",
    textShadow: "0 1px 0 rgba(255,246,200,0.8), 0 -0.5px 0 rgba(60,36,0,0.6)",
  },
  silver: {
    backgroundImage: `${GRAIN}, linear-gradient(160deg, #ffffff 0%, #d9dce1 28%, #9ea3ab 55%, #e4e7eb 78%, #7f848c 100%)`,
    boxShadow:
      "inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(40,44,52,0.4), 0 0 0 0.5px rgba(50,54,62,0.65), 0 1px 1.5px rgba(0,0,0,0.35)",
    color: "#3a3e45",
    textShadow: "0 1px 0 rgba(255,255,255,0.85), 0 -0.5px 0 rgba(20,22,28,0.5)",
  },
  bronze: {
    backgroundImage: `${GRAIN}, linear-gradient(160deg, #f7d2b0 0%, #d9905a 28%, #9c5a2a 55%, #e0a06c 78%, #7a4016 100%)`,
    boxShadow:
      "inset 0 1px 0 rgba(255,235,215,0.7), inset 0 -1px 0 rgba(80,36,6,0.45), 0 0 0 0.5px rgba(80,40,10,0.7), 0 1px 1.5px rgba(0,0,0,0.35)",
    color: "#4f2408",
    textShadow: "0 1px 0 rgba(255,222,196,0.7), 0 -0.5px 0 rgba(50,20,0,0.55)",
  },
};

export const WINDOW_PR_METAL: Record<PrWindowDays, Metal> = {
  90: "gold",
  60: "silver",
  30: "bronze",
};

/** "90-day PR", for labels and screen readers. */
export function windowPrLabel(days: PrWindowDays): string {
  return `${days}-day PR`;
}

const SIZES = {
  sm: "rounded-[3px] px-[3px] text-[9px] leading-[13px]",
  md: "rounded-[4px] px-1 text-[11px] leading-4",
  lg: "rounded-[5px] px-[5px] text-[13px] leading-5",
} as const;

function Plate({
  metal,
  text,
  label,
  size = "sm",
  className = "",
}: {
  metal: Metal;
  text: string;
  label: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`pointer-events-none inline-flex shrink-0 select-none items-center justify-center font-sans font-extrabold tracking-wider ${SIZES[size]} ${className}`}
      style={METALS[metal]}
    >
      {text}
    </span>
  );
}

export function PrBadge({
  label = "Personal record",
  size,
  className,
}: {
  label?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return <Plate metal="gold" text="PR" label={label} size={size} className={className} />;
}

export function WindowPrPlate({
  days,
  size,
  className,
}: {
  days: PrWindowDays;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <Plate
      metal={WINDOW_PR_METAL[days]}
      text={`${days}D`}
      label={windowPrLabel(days)}
      size={size}
      className={className}
    />
  );
}
