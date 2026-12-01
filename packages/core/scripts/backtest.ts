import { readFileSync } from "node:fs";
import { backtestExport } from "../src/dpr/backtest-export";
import type { DprPresetName } from "../src/dpr/presets";

/**
 * Scores PRP against a JSON data export (Profile → Export → JSON):
 *   pnpm --filter @jim/core backtest <export.json> [--increment 5] [--preset moderate]
 * Prints the replay of today's engine over the whole history and the
 * suggestions stored with each workout, as JSON.
 */
function main(): void {
  const args = process.argv.slice(2);
  const path = args.find((arg) => !arg.startsWith("--") && !/^\d/.test(arg));
  const flag = (name: string) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? undefined : args[at + 1];
  };
  if (!path || path === flag("increment") || path === flag("preset")) {
    console.error("Usage: backtest <export.json> [--increment 5] [--preset moderate]");
    process.exit(1);
  }
  const increment = flag("increment");
  const report = backtestExport(JSON.parse(readFileSync(path, "utf8")), {
    increment: increment === undefined ? undefined : Number(increment),
    preset: flag("preset") as DprPresetName | undefined,
  });
  console.log(JSON.stringify(report, null, 2));
}

main();
