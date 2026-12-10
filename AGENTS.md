# Agent instructions

**Before any change merges, check the diff against the pre-ship checklist in
[`docs/LESSONS.md`](docs/LESSONS.md).** Each line is a bug that already reached the user's phone.
In auto-ship a review subagent does this pass; otherwise do it yourself. When you fix a bug, add a
row to [`docs/LESSONS-LEDGER.md`](docs/LESSONS-LEDGER.md) in the same PR.

Also read, when they apply:

- `docs/DESIGN.md`: before building or redesigning a screen, or writing a mockup. Jackson's design
  rules: Apple-style tokens, concentric radii, no explainer copy, Plan's program in the first view,
  every exercise opens its card, Solar icons.
- `docs/PWA.md`: before building or changing any screen, overlay, popup or input.
- `docs/ANIMATION.md`: before any touch, gesture, transition or animation work. The 20 motion
  rules (easing, timing, press scale, popover origin, exits, reduced motion).
- `docs/WORKFLOW.md`: how work flows (mockup, then auto-ship), standing rules (MCP parity, ledger
  rows), parallel-PR migration collisions, and where mockups and reports go.
- `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`: local-first IndexedDB, append-only sets,
  foreground-driven sync.

Run `pnpm lint`, `pnpm typecheck` and `pnpm test` before pushing. To see a UI change in the real
signed-in app, use the `run-app` skill (`pnpm dev:stack`).
