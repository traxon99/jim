import { Avatar } from "@/components/friends/avatar";

/**
 * A co-op member's avatar with their progress drawn round it (issue #976):
 * the ring fills as their workout does. Decorative; the name sits beside it.
 */
export function CoopRingAvatar({
  username,
  avatar,
  progress,
  size = 44,
  live = false,
}: {
  username: string | null;
  avatar: string | null;
  /** 0 to 1. */
  progress: number;
  size?: number;
  /** A green dot for someone lifting right now. */
  live?: boolean;
}) {
  const stroke = 2.5;
  const radius = size / 2 - stroke / 2;
  const circumference = 2 * Math.PI * radius;
  const inner = size - 8;
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-zinc-900/10 dark:stroke-white/15"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${circumference * Math.max(0, Math.min(1, progress))} ${circumference}`}
          className="stroke-current text-accent transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none"
        />
      </svg>
      <Avatar
        username={username}
        avatar={avatar}
        className="text-sm"
        style={{ width: inner, height: inner }}
      />
      {live && (
        <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full bg-done ring-2 ring-white dark:ring-zinc-900" />
      )}
    </span>
  );
}
