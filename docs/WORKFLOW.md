# How work gets done on Jim

Jim has one maintainer, Jackson, and most changes are built by agents. This is the working
agreement: how an idea becomes a merged PR, and where the pieces go.

---

## 1. From idea to merge

1. **Redesigns start as a mockup.** Any proposed UI change Jackson should see before it is built
   gets a before/after board with the `mockup` skill (`.claude/skills/mockup`): the real app as
   "before", an HTML mockup as "after", light and dark. When there are several directions, show
   them as options (A, B, C) on one board and let Jackson pick. Follow `docs/DESIGN.md` and the
   `apple-design` skill in the mockup.
2. **Ship with auto-ship.** Once Jackson approves ("ship it", "auto-ship"), the `auto-ship` skill
   (`.claude/skills/auto-ship`) takes it end to end: one tracking issue, a branch, the change,
   lint/typecheck/test, a fresh review subagent against `docs/LESSONS.md`, a PR with `Fixes #NN`,
   then merge when CI is green. The issue closes with the merge.
3. **Screenshots of what shipped** come from the real signed-in app with the `run-app` skill
   (`pnpm dev:stack`, `pnpm dev:shot`) at 393×852, light and dark.
4. **Bigger features get designed first.** For a feature with open product questions, grill it
   (decisions recorded on the issue or as an ADR in `docs/DECISIONS.md`), then split it into
   issues under a tracking issue and ship them one PR each.

## 2. Standing rules

- **App and MCP stay at parity.** If a user can do it in the app, it gets an MCP tool in the same
  PR (auto-ship step 4). When it's unclear (it publishes to other people, or only makes sense on
  the phone), ask Jackson instead of guessing.
- **Every bug fix adds a ledger row** to `docs/LESSONS-LEDGER.md` and, if it isn't covered yet, a
  rule in `docs/LESSONS.md` or a guard test.
- **Every design rule Jackson sets goes into `docs/DESIGN.md`** in the PR that ships it.
- **Every user-facing merge updates `LATEST_RELEASE_NOTE`** (`apps/web/lib/pwa/notifications.ts`,
  auto-ship step 7).

## 3. Parallel PRs and migration numbers

Drizzle numbers migrations in sequence and each snapshot chains on the last, so two branches that
both add a migration collide on `packages/db/drizzle/meta/_journal.json` and the same-numbered
`meta/NNNN_snapshot.json`. When main moves under your branch:

1. Merge `origin/main`, take main's journal and snapshots (`git checkout --theirs` on
   `packages/db/drizzle/meta/`), and `git rm` your own `.sql`.
2. In `packages/db`, regenerate:
   `DATABASE_URL=postgres://x@localhost/x pnpm db:generate --name <name>` (a dummy URL is enough),
   then from the repo root `pnpm exec biome check --write packages/db/drizzle`.
3. Check the new entry's `when` in `_journal.json` is later than the one before it (#775).
4. Merge as soon as CI is green and `git log HEAD..origin/main` is empty, before main moves again.

## 4. Mockups, reports and other files outside the repo

Agent work in the Claude project keeps its non-code output in the project's shared files folder,
not in the repo:

- **Mockups and screenshots:** `screenshots/<topic>/` (kebab-case topic). Inside: `before/`,
  `after/`, `mockup-source.html` (`?dark`, `?screen=`), `board.html`, `overview-light.png`,
  `overview-dark.png` and `scripts/`, as the `mockup` skill lays out. Screenshots of the built
  version go in `screenshots/<topic>/shipped/`. A second round on the same topic gets a new
  folder (`completed-sets-v2`).
- **Reports and research:** `reports/<topic>-YYYY-MM-DD.md`.
- **PR screenshots that belong with the code** go in the repo under `docs/pr-screenshots/<topic>/`.
