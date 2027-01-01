import { describe, expect, it, vi } from "vitest";
import { uuidv7 } from "../../uuid";
import { type InboxEntry, drainInbox } from "../inbox";

const line = (values: object) =>
  JSON.stringify({
    id: uuidv7(),
    kind: "mark_sick_day",
    payload: { day: "2026-07-15" },
    createdAt: "2026-07-15T09:00:00Z",
    source: "siri",
    ...values,
  });

function ports(apply: (entry: InboxEntry) => Promise<void> = async () => {}) {
  const applied = new Set<string>();
  return {
    applied,
    wasApplied: (id: string) => applied.has(id),
    recordApplied: async (id: string) => void applied.add(id),
    apply: vi.fn(apply),
    onError: vi.fn(),
  };
}

describe("draining the inbox", () => {
  it("applies each id once, in order, within a file and across files", async () => {
    const [a, b] = [line({}), line({ payload: { day: "2026-07-14" } })];
    const p = ports();
    expect(await drainInbox(`${a}\n${b}\n${a}\n`, p)).toBe(true);
    expect(await drainInbox(`${b}\n`, p)).toBe(true);
    expect(p.apply.mock.calls.map(([entry]) => entry.payload)).toEqual([
      { day: "2026-07-15" },
      { day: "2026-07-14" },
    ]);
  });

  it("drops lines it can't read and applies the rest", async () => {
    const p = ports();
    const text = [
      "{half a li",
      line({ kind: "from_a_newer_extension" }),
      line({ payload: { day: "2026-02-31" } }),
      line({ id: "not-an-id" }),
      line({}),
    ].join("\n");
    expect(await drainInbox(text, p)).toBe(true);
    expect(p.apply).toHaveBeenCalledTimes(1);
    expect(p.onError).toHaveBeenCalledTimes(4);
  });

  it("keeps the file when an entry fails, and retries only that one", async () => {
    let broken = true;
    const [bad, good] = [line({ source: "widget" }), line({})];
    const p = ports(async (entry) => {
      if (broken && entry.source === "widget") throw new Error("disk full");
    });
    expect(await drainInbox(`${bad}\n${good}`, p)).toBe(false);
    broken = false;
    expect(await drainInbox(`${bad}\n${good}`, p)).toBe(true);
    expect(p.apply.mock.calls.map(([entry]) => entry.source)).toEqual(["widget", "siri", "widget"]);
  });
});
