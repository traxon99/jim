import { readFileSync } from "node:fs";
import path from "node:path";
import { readCode, sourceFiles } from "@/lib/test/source-scan";
import { describe, expect, it } from "vitest";

// jsdom can't measure layout, so these lock down the CSS that keeps forms
// inside a 393px screen (docs/PWA.md §3, docs/LESSONS.md).

const webRoot = path.resolve(__dirname, "../..");

describe("layout guards", () => {
  it("clips horizontal overflow on the shell scroller so base pages never scroll sideways (#762)", () => {
    const scroller = readFileSync(path.join(webRoot, "components/shell-scroller.tsx"), "utf8");
    expect(scroller).toMatch(/overflow-x-clip/);
    expect(scroller).toMatch(/\bmin-w-0\b/);
  });

  it("reserves the tallest sync row so status changes cannot move the tabs (#679)", () => {
    const bar = readFileSync(path.join(webRoot, "components/bottom-tab-bar.tsx"), "utf8");
    expect(bar).toMatch(/<div className="[^"]*\bh-13\b[^"]*">\s*\{syncStatus\}\s*<\/div>/);
  });

  it("hides the tab bar while an input holds the keyboard (#729)", () => {
    const bar = readFileSync(path.join(webRoot, "components/bottom-tab-bar.tsx"), "utf8");
    expect(bar).toContain("const hiddenForKeyboard = useHideTabBarForKeyboard()");
    expect(bar).toContain('hiddenForKeyboard ? "invisible opacity-0"');
  });

  it("floats the workout timers just above the tab pill, not over its sync slot (#729)", () => {
    for (const file of ["rest-timer-bar.tsx", "set-timer-bar.tsx"]) {
      const bar = readFileSync(path.join(webRoot, "components/workout", file), "utf8");
      expect(bar).not.toContain("var(--tab-bar-height");
      expect(bar).toContain("timerBarStyle(aboveTabBar)");
      expect(bar).toContain("usePublishFloatingTimerHeight(");
    }
    const chrome = readFileSync(
      path.join(webRoot, "components/workout/timer-bar-chrome.ts"),
      "utf8",
    );
    expect(chrome).not.toContain("tab-bar-glass");
    const bar = readFileSync(path.join(webRoot, "components/bottom-tab-bar.tsx"), "utf8");
    expect(bar).toContain("hiddenForKeyboard ? 0 :");
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    expect(css).not.toMatch(/\.timer-pill\s*\{[^}]*backdrop-filter/);
    expect(css).toMatch(/\.tab-bar-sync-slot\s*\{[^}]*var\(--floating-timer-height/);
  });

  it("keeps focused inputs clear of the tab bar and floating timer (#989)", () => {
    const scroller = readFileSync(path.join(webRoot, "components/shell-scroller.tsx"), "utf8");
    expect(scroller).toMatch(
      /scrollPaddingBottom:[\s\S]*--tab-bar-height[\s\S]*--floating-timer-height/,
    );
    const layout = readFileSync(path.join(webRoot, "app/(shell)/layout.tsx"), "utf8");
    expect(layout).toMatch(/paddingBottom:[\s\S]*--tab-bar-height[\s\S]*--floating-timer-height/);
  });

  it("resets fieldset min-width so forms can't grow wider than the screen (#458)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    expect(css).toMatch(/fieldset\s*\{[^}]*min-width:\s*0/);
  });

  it("keeps the global touch-action rule in a layer, so `touch-none` can win (#663)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    // Strip @layer blocks (one level of nesting), then make sure no
    // touch-action declaration is left outside a layer: unlayered CSS beats
    // every Tailwind utility.
    const unlayered = css.replace(/@layer\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    expect(unlayered).not.toMatch(/touch-action:\s*manipulation/);
    expect(css).toMatch(/touch-action:\s*manipulation/);
  });

  it("pads the side safe areas, so landscape content clears the Dynamic Island (#673)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    expect(css).toMatch(/body\s*\{[^}]*padding-left:\s*env\(safe-area-inset-left\)/);
    // Full-screen overlays (fixed, edge to edge, with their own page
    // background) sit outside body's padding, so they pad themselves.
    const offenders = ["app", "components"]
      .flatMap((dir) => sourceFiles(path.join(webRoot, dir)))
      .filter((file) =>
        [...readFileSync(file, "utf8").matchAll(/className="([^"]*)"/g)].some(
          ([, classes = ""]) =>
            /\bfixed inset-0\b/.test(classes) &&
            /\bbg-white\b/.test(classes) &&
            !/\bsafe-x\b/.test(classes),
        ),
      )
      .map((file) => path.relative(webRoot, file));
    expect(offenders).toEqual([]);
  });

  it("never sizes a fieldset to its content, which undoes that reset", () => {
    const offenders = ["app", "components"]
      .flatMap((dir) => sourceFiles(path.join(webRoot, dir)))
      .filter((file) =>
        /<fieldset[^>]*\bmin-w-(min|max|fit|auto)\b/.test(readFileSync(file, "utf8")),
      )
      .map((file) => path.relative(webRoot, file));
    expect(offenders).toEqual([]);
  });

  it("keeps glass see-through: no border-box background layer under a translucent fill (#717)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    // The gradient-border trick (a border-box layer behind a padding-box
    // fill) paints under the whole shape, so a translucent fill turns solid.
    // Draw rims with inset box-shadow or a plain border.
    expect(css).not.toMatch(/background(-clip)?:[^;]*\bborder-box\b/);
  });

  it("keeps the page header's title and buttons sharp: no backdrop-filter behind them (#720)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    // The blur belongs over the status bar (.status-bar-scrim); behind the
    // header it made the title and buttons look blurred on the phone.
    const rules = [...css.matchAll(/\.floating-header-backdrop\s*\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, body] of rules) expect(body).not.toMatch(/backdrop-filter/);
    const header = readFileSync(path.join(webRoot, "components/page-header.tsx"), "utf8");
    expect(header).not.toMatch(/backdrop-blur/);
  });

  it("keeps iOS 26's scroll-edge blur off the header: a solid, hittable status-bar band (#772)", () => {
    const css = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    // WebKit only skips its own top-edge blur when the top edge hit-tests to
    // a fixed, full-width box with a plain background color. Glass (backdrop
    // filter, mask) or pointer-events: none brings the blur back over the header.
    const rules = [...css.matchAll(/\.status-bar-scrim\s*\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    const [, base] = rules[0];
    expect(base).toMatch(/position:\s*fixed/);
    expect(base).toMatch(/background-color:\s*var\(--background\)/);
    for (const [, body] of rules) {
      expect(body).not.toMatch(
        /backdrop-filter|mask-image|pointer-events:\s*none|opacity|rgb\([^)]*\/|background:/,
      );
    }
  });

  it("starts screens at --top-inset, below iOS 26's edge blur, not at the raw safe-area inset (#772)", () => {
    // Only globals.css reads env(safe-area-inset-top): it defines --top-inset
    // (24px lower in the installed iOS app) and sizes the status-bar band.
    const offenders = ["app", "components"]
      .flatMap((dir) => sourceFiles(path.join(webRoot, dir), [".tsx", ".ts"]))
      .filter((file) => readCode(file).includes("safe-area-inset-top"))
      .map((file) => path.relative(webRoot, file));
    expect(offenders).toEqual([]);
  });
});
