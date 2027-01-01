import { describe, expect, it, vi } from "vitest";
import { createOpenField, registerOpenField, saveOpenFields } from "../open-fields";

describe("open fields", () => {
  it("saves an edit still being typed when the workout is finished, once", async () => {
    const save = vi.fn(async () => {});
    const field = createOpenField(save);
    const close = registerOpenField(field);
    field.type("1");
    field.type("11");
    await saveOpenFields();
    await field.save();
    expect(save.mock.calls).toEqual([["11"]]);
    close();
  });

  it("waits for a save that leaving the field already started", async () => {
    let finish = () => {};
    const written = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const field = createOpenField(() => written);
    const close = registerOpenField(field);
    field.type("11");
    void field.save();
    let done = false;
    const all = saveOpenFields().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    finish();
    await all;
    expect(done).toBe(true);
    close();
  });

  it("leaves a field alone that nobody typed in, or that's gone", async () => {
    const save = vi.fn(async () => {});
    const untouched = registerOpenField(createOpenField(save));
    const gone = createOpenField(save);
    const close = registerOpenField(gone);
    gone.type("5");
    close();
    await saveOpenFields();
    expect(save).not.toHaveBeenCalled();
    untouched();
  });

  it("reports a number that can't be saved, so Finish can stop", async () => {
    const field = createOpenField(() => Promise.reject(new Error("too big")));
    const close = registerOpenField(field);
    field.type("99999");
    await expect(saveOpenFields()).rejects.toThrow("too big");
    // Said once: the next Finish goes ahead with the number that was saved before.
    await saveOpenFields();
    close();
  });
});
