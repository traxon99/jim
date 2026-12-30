"use client";

import { authErrorMessage } from "@/lib/auth/error-message";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useState } from "react";

type Status = "idle" | "submitting" | "sent" | "resending" | "error";

export function ForgotPasswordForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await send("submitting");
  }

  async function send(pending: "submitting" | "resending") {
    setStatus(pending);

    const supabase = createClient();
    const redirectUrl = new URL("/auth/confirm", window.location.origin);
    redirectUrl.searchParams.set(
      "next",
      next === "/" ? "/reset-password" : `/reset-password?next=${encodeURIComponent(next)}`,
    );

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectUrl.toString(),
    });

    if (error) {
      setStatus("error");
      setErrorMessage(authErrorMessage(error));
      return;
    }

    setStatus("sent");
  }

  const loginHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
  const backLink = (
    <p className="text-sm text-zinc-600 dark:text-zinc-400">
      <Link href={loginHref} className="font-medium underline underline-offset-4">
        Back to sign in
      </Link>
    </p>
  );

  if (status === "sent" || status === "resending") {
    return (
      <>
        <div>
          <h1 className="text-2xl font-semibold">Check your email</h1>
          <p className="allow-pwa-select mt-1 max-w-xs text-sm text-zinc-600 dark:text-zinc-400">
            We sent a reset link to <strong>{email}</strong>. Not there? Check your spam folder.
          </p>
        </div>
        <div className="flex w-full max-w-xs flex-col gap-3">
          <button
            type="button"
            disabled={status === "resending"}
            onClick={() => void send("resending")}
            className="rounded-lg bg-accent px-4 py-3 text-base font-medium text-accent-foreground disabled:opacity-50"
          >
            {status === "resending" ? "Sending…" : "Send it again"}
          </button>
          <button
            type="button"
            onClick={() => setStatus("idle")}
            className="rounded-lg px-4 py-3 text-base font-medium text-accent"
          >
            Use a different email
          </button>
          {backLink}
        </div>
      </>
    );
  }

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold">Reset password</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Enter your email and we'll send you a link to reset your password.
        </p>
      </div>
      <form onSubmit={handleSubmit} className="flex w-full max-w-xs flex-col gap-3">
        <label htmlFor="email" className="sr-only">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
        />
        <button
          type="submit"
          disabled={status === "submitting"}
          className="rounded-lg bg-accent px-4 py-3 text-base font-medium text-accent-foreground disabled:opacity-50"
        >
          {status === "submitting" ? "Sending…" : "Send reset link"}
        </button>
        {status === "error" && (
          <p role="alert" className="allow-pwa-select text-sm text-red-600 dark:text-red-400">
            {errorMessage}
          </p>
        )}
        {backLink}
      </form>
    </>
  );
}
