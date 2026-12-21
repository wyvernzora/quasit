import { expect, it } from "vitest";

import type { TriggerStore } from "@quasit/core";

const state = { cursor: { after: [1, 2] }, polledAt: 10 };

/** Supply a fresh store per test. Adapters may use Vitest cleanup hooks for temporary resources. */
export function triggerStoreContract(setup: () => TriggerStore | Promise<TriggerStore>) {
  it("reads an unknown trigger as undefined and round-trips a stored state", async () => {
    const store = await setup();
    expect(await store.get("flow#0")).toBeUndefined();
    await store.set("flow#0", state);
    expect(await store.get("flow#0")).toEqual(state);
  });

  it("replaces the whole state, so a later state without a cursor drops it", async () => {
    const store = await setup();
    await store.set("flow#0", state);
    await store.set("flow#0", { polledAt: 20, error: "invalid" });
    expect(await store.get("flow#0")).toEqual({ polledAt: 20, error: "invalid" });
  });

  it("detaches nested values on both write and read", async () => {
    const store = await setup();
    const written = structuredClone(state);
    await store.set("flow#0", written);
    written.cursor.after.push(3);
    const read = await store.get("flow#0");
    expect(read).toEqual(state);
    (read?.cursor as typeof state.cursor).after.push(4);
    expect(await store.get("flow#0")).toEqual(state);
  });

  it("snapshots the state when set is called, before its promise settles", async () => {
    const store = await setup();
    const written = structuredClone(state);
    const setting = store.set("flow#0", written);
    written.cursor.after.push(3);
    await setting;
    expect(await store.get("flow#0")).toEqual(state);
  });

  it("keeps each trigger's state separate", async () => {
    const store = await setup();
    await store.set("flow#0", state);
    await store.set("flow#1", { cursor: "other", polledAt: 11 });
    await store.set("other#0", { polledAt: 12, error: "timeout" });
    expect(await store.get("flow#0")).toEqual(state);
    expect(await store.get("flow#1")).toEqual({ cursor: "other", polledAt: 11 });
    expect(await store.get("other#0")).toEqual({ polledAt: 12, error: "timeout" });
    expect(await store.get("flow")).toBeUndefined();
  });
}
