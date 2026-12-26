import { SitePage } from "@/components/site/site-page";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Privacy · Jim",
  description: "What Jim stores, who it goes to and how to delete it.",
};

const UPDATED = "December 25, 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[23px] leading-tight font-bold tracking-[-0.015em]">{title}</h2>
      {children}
    </section>
  );
}

const GLANCE = [
  ["Ads", "None"],
  ["Selling your data", "Never"],
  ["Sharing with Claude", "Off until you connect it"],
  ["Your data", "Export or delete it"],
] as const;

const LIST = "flex list-disc flex-col gap-1.5 pl-5";

/**
 * The privacy policy, readable by anyone in any browser: Garmin and people
 * deciding whether to sign up open it without an account. Keep it true: a new
 * kind of data, or a new service that receives any, changes this page in the
 * same PR.
 */
export default function PrivacyPage() {
  return (
    <SitePage>
      <article className="mx-auto flex w-full max-w-[680px] flex-col gap-8 pt-6 pb-16 text-[17px] leading-relaxed md:pt-11 md:pb-20">
        <header>
          <h1 className="text-[44px] leading-[1.02] font-extrabold tracking-[-0.045em] md:text-6xl">
            Privacy policy
          </h1>
          <p className="mt-3 text-zinc-500 dark:text-zinc-400">Updated {UPDATED}</p>
        </header>
        <dl className="surface divide-y divide-zinc-900/[0.09] px-5 dark:divide-white/10">
          {GLANCE.map(([name, answer]) => (
            <div key={name} className="flex justify-between gap-5 py-3.5">
              <dt className="font-semibold">{name}</dt>
              <dd className="text-right text-zinc-500 dark:text-zinc-400">{answer}</dd>
            </div>
          ))}
        </dl>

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
              href="https://github.com/traxon99/jim/issues/new"
              className="font-medium underline underline-offset-4"
            >
              GitHub
            </a>
            . Messages there are public, so leave out anything private. If this policy changes, the
            date at the top changes with it.
          </p>
        </Section>
      </article>
    </SitePage>
  );
}
