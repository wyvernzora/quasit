import { expect, it } from "vitest";

import type { TriggerStore } from "@quasit/core";

const state = { cursor: { after: [1, 2] }, polledAt: 10 };

/** The part that a store with several connections can fail where one with a single connection cannot. */
export function keepsTheLastWrite(setup: () => TriggerStore | Promise<TriggerStore>) {
  it("keeps the last of several set calls for one trigger that were not awaited", async () => {
    const store = await setup();
    // Many rounds, so a store that lets the writes race loses the last one at least once.
    for (let round = 0; round < 50; round++) {
      const writes = Array.from({ length: 20 }, (_, i) => store.set("flow#claim", { cursor: [round, i], polledAt: i }));
      await Promise.all(writes);
      expect(await store.get("flow#claim")).toEqual({ cursor: [round, 19], polledAt: 19 });
    }
  });
}

/** Supply a fresh store per test. Adapters may use Vitest cleanup hooks for temporary resources. */
export function triggerStoreContract(setup: () => TriggerStore | Promise<TriggerStore>) {
  it("reads an unknown trigger as undefined and round-trips a stored state", async () => {
    const store = await setup();
    expect(await store.get("flow#claim")).toBeUndefined();
    await store.set("flow#claim", state);
    expect(await store.get("flow#claim")).toEqual(state);
  });

  it("replaces the whole state, so a later state without a cursor drops it", async () => {
    const store = await setup();
    await store.set("flow#claim", state);
    await store.set("flow#claim", { polledAt: 20, error: "invalid" });
    expect(await store.get("flow#claim")).toEqual({ polledAt: 20, error: "invalid" });
  });

  it("detaches nested values on both write and read", async () => {
    const store = await setup();
    const written = structuredClone(state);
    await store.set("flow#claim", written);
    written.cursor.after.push(3);
    const read = await store.get("flow#claim");
    expect(read).toEqual(state);
    (read?.cursor as typeof state.cursor).after.push(4);
    expect(await store.get("flow#claim")).toEqual(state);
  });

  it("snapshots the state when set is called, before its promise settles", async () => {
    const store = await setup();
    const written = structuredClone(state);
    const setting = store.set("flow#claim", written);
    written.cursor.after.push(3);
    await setting;
    expect(await store.get("flow#claim")).toEqual(state);
  });

  keepsTheLastWrite(setup);

  it("keeps each trigger's state separate", async () => {
    const store = await setup();
    await store.set("flow#claim", state);
    await store.set("flow#slow", { cursor: "other", polledAt: 11 });
    await store.set("other#claim", { polledAt: 12, error: "timeout" });
    expect(await store.get("flow#claim")).toEqual(state);
    expect(await store.get("flow#slow")).toEqual({ cursor: "other", polledAt: 11 });
    expect(await store.get("other#claim")).toEqual({ polledAt: 12, error: "timeout" });
    expect(await store.get("flow")).toBeUndefined();
  });
}
