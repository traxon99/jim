import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Privacy · Jim",
  description: "What Jim stores, who it goes to and how to delete it.",
};

const UPDATED = "December 25, 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
      {children}
    </section>
  );
}

const LIST = "flex list-disc flex-col gap-1.5 pl-5";

/**
 * The privacy policy, readable by anyone in any browser: Garmin and people
 * deciding whether to sign up open it without an account. Keep it true: a new
 * kind of data, or a new service that receives any, changes this page in the
 * same PR.
 */
export default function PrivacyPage() {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <article
        className="allow-pwa-select mx-auto flex w-full max-w-2xl flex-col gap-7 px-5 pt-8 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300 [&_h1]:text-zinc-950 [&_h2]:text-zinc-950 dark:[&_h1]:text-zinc-50 dark:[&_h2]:text-zinc-50"
        style={{ paddingBottom: "max(2.5rem, env(safe-area-inset-bottom))" }}
      >
        <header>
          <h1 className="text-3xl font-bold tracking-[-0.02em]">Privacy policy</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Updated {UPDATED}</p>
        </header>
        <p>
          Jim is a strength training app made and run by one independent developer. It has no ads,
          and your data is never sold.
        </p>

        <Section title="What Jim stores">
          <ul className={LIST}>
            <li>Your account: email address, password (hashed), username and settings.</li>
            <li>
              Your training: workouts, sets, routines, programs, records, notes, gyms and gym cards.
            </li>
            <li>
              What you choose to log about your body: weight, measurements, sex, birth date,
              injuries, sick days and progress photos.
            </li>
            <li>Friends, posts, comments and reactions.</li>
            <li>
              Data from services you connect, such as Garmin Connect, and the sign-in tokens for
              them, which are encrypted.
            </li>
            <li>
              Technical data: the days you open the app, its version, errors and loading times.
            </li>
          </ul>
          <p>A copy of your training is also kept on your phone, so Jim works offline.</p>
        </Section>

        <Section title="Garmin data">
          <p>
            If you connect Garmin Connect, Garmin sends Jim your activities (with heart rate,
            calories, distance and time), sleep, heart rate variability, resting heart rate, Body
            Battery and weigh-ins. Jim uses it to show your heart rate on workouts, your cardio in
            History, your bodyweight and a daily readiness estimate.
          </p>
          <ul className={LIST}>
            <li>It is shown only to you. It is not put in posts, leaderboards or Strava.</li>
            <li>
              It goes to Claude, an AI assistant made by Anthropic, only if you turn on “Share
              Garmin data with Claude”. That is off until you turn it on, and you can turn it off at
              any time.
            </li>
            <li>Jim does not use it to train AI models.</li>
            <li>
              You can disconnect in Settings → Connections → Garmin Connect, and choose there to
              delete everything Garmin sent.
            </li>
          </ul>
        </Section>

        <Section title="Who else handles your data">
          <ul className={LIST}>
            <li>Vercel hosts the app.</li>
            <li>Supabase hosts the database, sign-in and photos.</li>
            <li>Fly.io hosts the server that lets Claude and other tools you allow read Jim.</li>
            <li>Upstash schedules notifications such as the rest timer.</li>
            <li>Apple, Google, Mozilla or Microsoft deliver notifications to your device.</li>
            <li>OpenStreetMap supplies the map when you open a map of your gyms.</li>
            <li>Strava receives your finished workouts, if you connect it.</li>
            <li>Claude receives what it asks Jim for, if you connect it.</li>
            <li>
              GitHub receives feedback you send from the app. It is published there without your
              name or email, so leave out anything private.
            </li>
          </ul>
        </Section>

        <Section title="Who can see it">
          <p>
            Friends you accept can see your finished workouts and what you post. Anyone with a share
            link can see what you shared with it. The developer can access stored data to run and
            fix Jim and to help you.
          </p>
        </Section>

        <Section title="Keeping and deleting it">
          <p>
            Your data is kept while you have an account. Error and loading time records are deleted
            after 30 days. You can export your data and delete individual entries in the app. To
            delete your account and everything in it, contact the developer.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Reach the developer through{" "}
            <a
              href="https://github.com/traxon99"
              className="font-medium underline underline-offset-4"
            >
              GitHub
            </a>
            . If this policy changes, the date at the top changes with it.
          </p>
        </Section>

        <p>
          <Link href="/login" className="font-medium underline underline-offset-4">
            Jim
          </Link>
        </p>
      </article>
    </main>
  );
}
