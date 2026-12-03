import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TRACE_EXCLUDES } from "../../next.config";

// docs/LESSONS.md, Release: sharp and its libvips builds (~37 MB) were traced
// into every Vercel function and filled the free plan's 10 GB of Function
// Storage. Keep them out of every route's trace.

describe("server function traces", () => {
  it("leave out sharp and its @img libvips builds, from pnpm's store and a hoisted install", () => {
    expect(TRACE_EXCLUDES).toEqual(
      expect.arrayContaining([
        "../../node_modules/.pnpm/sharp@*/**",
        "../../node_modules/.pnpm/@img+*/**",
        "node_modules/sharp/**",
        "node_modules/@img/**",
      ]),
    );
  });

  it("apply the excludes to every route", () => {
    const source = readFileSync(path.resolve(__dirname, "../../next.config.ts"), "utf8");
    expect(source).toMatch(/outputFileTracingExcludes:\s*\{\s*"\*\*\/\*":\s*TRACE_EXCLUDES/);
  });
});
