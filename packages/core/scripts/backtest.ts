import { readFileSync } from "node:fs";
import { type BacktestEngine, backtestExport } from "../src/dpr/backtest-export";
import type { DprPresetName } from "../src/dpr/presets";

/**
 * Scores PRP against a JSON data export (Profile → Export → JSON):
 *   pnpm --filter @jim/core backtest <export.json> [--increment 5] [--preset moderate] [--engine v1]
 * Prints the replay of today's engine (or the v1 rules, to compare) over the
 * whole history and the suggestions stored with each workout, as JSON.
 */
function main(): void {
  const args = process.argv.slice(2);
  const path = args.find((arg) => !arg.startsWith("--") && !/^\d/.test(arg));
  const flag = (name: string) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? undefined : args[at + 1];
  };
  if (!path || [flag("increment"), flag("preset"), flag("engine")].includes(path)) {
    console.error(
      "Usage: backtest <export.json> [--increment 5] [--preset moderate] [--engine v1]",
    );
    process.exit(1);
  }
  const increment = flag("increment");
  const report = backtestExport(JSON.parse(readFileSync(path, "utf8")), {
    increment: increment === undefined ? undefined : Number(increment),
    preset: flag("preset") as DprPresetName | undefined,
    engine: flag("engine") as BacktestEngine | undefined,
  });
  console.log(JSON.stringify(report, null, 2));
}

main();
