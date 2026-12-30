import Link from "next/link";

// A mistyped or stale URL in the installed app has no address bar to fall
// back on, so the 404 links straight back to the Workout tab (#993).
export default function NotFound() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 bg-white px-6 text-center text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50"
      style={{
        paddingTop: "var(--top-inset)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Link
        href="/workout"
        data-ripple
        className="flex h-12 w-full max-w-xs items-center justify-center rounded-control bg-accent text-base font-medium text-accent-foreground"
      >
        Go to Workout
      </Link>
    </div>
  );
}
