# The native iOS app

`apps/native` is an Expo app (ADR-031, issue #827). It has its own SQLite copy of the user's data
and syncs through the web app's `/api/sync` with the engine in `packages/core/src/sync`.

## Run it

You need Xcode and CocoaPods (`brew install cocoapods`). Check the repo out to a path without
spaces: React Native's iOS build scripts don't quote theirs.

```sh
pnpm dev:stack                             # the web app, auth stand-in and seeded data
pnpm --filter @jim/native ios              # builds, installs and opens it in the simulator
```

`ios` points the app at the dev stack; sign in with the account `pnpm dev:stack` prints. After the
first build, `pnpm --filter @jim/native dev:stack` is enough unless a native dependency or
`app.config.ts` changed. For a real server, copy `.env.example` to `.env` and use `dev`.

`ios/` is generated from `app.config.ts` and never committed or edited.

## Rules

- **Shared logic goes in `@jim/core`.** If a screen needs something from `apps/web/lib`, move it to
  core and re-export it, as `buildSessionListEntries` was.
- **Everything reads and writes through the store** (`src/lib/db`). Screens read with `useLive`,
  which re-reads when a table it named changes.
- **A new synced table** needs a new entry in `src/lib/db/migrations.ts`; a test fails until it has
  one. Never edit a shipped entry.
- **Don't add a native API's web twin.** `AbortSignal.timeout`, `crypto` and `localStorage` don't
  exist in Hermes.
- **Icons in the tab bar and headers are SF Symbols**, since iOS draws those bars itself.
- **Workout alerts are local notifications** (`src/lib/workout/alerts.ts`), never a server push. Each
  has a fixed id, so scheduling one again replaces it. The app isn't running when they go off: an
  idle workout is ended the next time the app runs, dated to its last set.
- **A screen with a large title mounts its `ScrollView` on the first frame**, with the loading state
  inside it. iOS looks for it once, when the screen appears, and otherwise leaves the title frozen
  over the content.
- **A scrolling screen with inputs sets `scrollToOverflowEnabled`** as well as
  `automaticallyAdjustKeyboardInsets`. Without it, focusing a field jumps the page.
- **A field that saves when it's left uses `useOpenField`.** Header buttons and leaving the app don't
  take focus from a field, so anything that ends its screen calls `saveOpenFields()` first.
- **Scrolling to the top of a screen under a header means `y: -headerHeight`** (`useHeaderHeight`).
  `y: 0` leaves the first row behind it.
- **The workout list and Focus view draw the same cards**, from `useWorkoutCards`. The list stays
  mounted under Focus view, so a one-off effect such as a haptic must not run in both.
- Tests run in Node (`pnpm --filter @jim/native test`), the store's on Node's own SQLite.

## TestFlight

[EAS](https://docs.expo.dev/build/introduction.md) builds, signs and uploads the app, so no
certificates live on anyone's Mac or in the repo. Run `eas` commands from `apps/native`.

**Before the first build**

1. The web app's half of ADR-031 is deployed. Until its `/api` routes accept a bearer token, the app
   signs in and then can't sync.
2. An [Apple Developer Program](https://developer.apple.com/programs/) membership and a free
   [Expo](https://expo.dev/signup) account.
3. The changes are committed: `eas.json` has `requireCommit`, so a build always matches a commit.

**Once, from a computer**

```sh
npm install --global eas-cli
eas login
eas init                                   # prints a project id
eas env:set --environment production --visibility plaintext --name EXPO_PUBLIC_JIM_URL --value https://…
eas env:set --environment production --visibility plaintext --name EXPO_PUBLIC_SUPABASE_URL --value https://…
eas env:set --environment production --visibility plaintext --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value …
eas build --platform ios --profile production --auto-submit
```

- `app.config.ts` is code, so `eas init` can't edit it. Add what it prints: `owner` and
  `extra: { eas: { projectId } }`. Then commit.
- The three values are the web app's own address, `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`. They ship inside the app, so none of them may be a secret.
- The first build asks for an Apple sign-in. Let EAS make the certificate, the profile, the App Store
  Connect app and its API key, and register the App Group.
- The build shows up in App Store Connect → TestFlight after Apple has processed it. Internal testers
  (up to 100 people on the team) get it without a review; external ones need Apple's beta review.

**After that**, `eas build --platform ios --profile production --auto-submit`, or the **TestFlight**
workflow in GitHub Actions with an `EXPO_TOKEN` secret. EAS counts the build number up. `version` in
`app.config.ts` is ours to raise.

**Check on a phone**, since the simulator can't show it:

- [ ] A rest alert and an idle alert arrive with the phone locked and in airplane mode.
- [ ] Haptics on ✓, on a PR and at the end of a rest.
- [ ] Log a workout in airplane mode, reconnect, and it's on the web app.
- [ ] Kill the app mid-workout; everything is there on reopening.
- [ ] Signing out leaves nothing in the snapshot.

**Still to do before App Store review**, none of which TestFlight needs for internal testers:
Sign in with Apple, account deletion in the app, screenshots, review notes with a demo account, and
the privacy answers, which must match `privacyManifests` in `app.config.ts`.

## Extensions: the snapshot and the inbox

Widgets, the Live Activity, Siri intents and the Watch app can't open the app's database. They share
two files with it in the App Group `group.com.jacksonyanek.jim`. The schemas are zod, in
`packages/core/src/extensions`; Swift decodes them by hand, so a changed shape bumps
`SNAPSHOT_VERSION`.

**`snapshot.json`: the app writes, extensions read.** It holds everything they show, worked out by
the same `@jim/core` functions as the app's screens. An extension never computes a number of its own.

- `createSnapshotWriter` rewrites it shortly after a change in the store or the rest timer, and has
  WidgetKit redraw. It writes nothing when nothing shown has changed, because iOS rations redraws.
- 1RMs count the sets of a workout in progress once the app is left, since that takes the whole
  history to work out.
- It isn't rewritten with the app closed. So an extension compares `restEndsAt` and
  `weekRing.weekEndsAt` with the clock, and picks today from `upNextByDay` by date.
- Signed out, it has `signedIn: false` and nobody's data.

**`inbox.jsonl`: extensions append, the app applies.** One JSON object per line:
`{ id, kind, payload, createdAt, source }`, where `id` is a UUIDv7.

| `kind` | `payload` | Same as |
|---|---|---|
| `log_prefilled_set` | the snapshot's `active.next`, `label` optional | ✓ on the next set, rest included |
| `log_body_measurement` | `{ kind: "bodyweight", value, unit, measuredAt }` | logging a weigh-in |
| `mark_sick_day` | `{ day }` | marking a sick day |

- Extensions append with `SharedFiles.appendToInbox` (`modules/jim-shared/ios/SharedFiles.swift`,
  Foundation only, so it can be compiled into each target). It takes the lock that keeps an append
  from being lost, and tells an open app with a Darwin notification.
- The app applies entries at launch, on return to the foreground, on that notification, and before
  it ends an idle workout. Each is applied once by id and dated to `createdAt`.
- A line that makes no sense is dropped. An entry that fails stays and is tried again.
- To add a kind: a member of `inboxEntrySchema` and a case in `applyInboxEntry`, calling the function
  the app's own button calls.

To try it in the simulator, write to the container and post the notification:

```sh
cd "$(xcrun simctl get_app_container booted com.jacksonyanek.jim groups | cut -f2)"
echo '{"id":"…","kind":"mark_sick_day","payload":{"day":"2026-07-15"},"createdAt":"2026-07-15T09:00:00Z","source":"test"}' >> inbox.jsonl
xcrun simctl spawn booted notifyutil -p com.jacksonyanek.jim.inbox
```

On a phone the App Group has to be registered with the Apple team; EAS does it with the first build.
