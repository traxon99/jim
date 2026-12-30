import Link from "next/link";

// The installed app has no address bar, so a mistyped or stale URL would be a
// dead end. Offer the way back in (#993). Signed-out visitors are sent on to
// login by the Workout route.
export default function NotFound() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 bg-white px-6 text-center text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50"
      style={{
        paddingTop: "var(--top-inset)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">Page not found</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          This page doesn&apos;t exist or has moved.
        </p>
      </div>
      <Link
        href="/workout"
        data-ripple
        className="flex h-12 w-full max-w-xs items-center justify-center rounded-xl bg-accent text-base font-medium text-accent-foreground"
      >
        Go to Workout
      </Link>
    </div>
  );
}
