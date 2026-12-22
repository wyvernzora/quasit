import { expect, it } from "vitest";

import { codes, type LeaseStore, QuasitError } from "@quasit/core";

/** A store built on a clock that only `advance` moves, by milliseconds. */
export interface LeaseSetup {
  readonly store: LeaseStore;
  readonly advance: (ms: number) => void;
}

/** Supply a fresh store per test. Adapters may use Vitest cleanup hooks for temporary resources. */
export function leaseStoreContract(setup: () => LeaseSetup | Promise<LeaseSetup>) {
  it("wins a free key, and a held key loses without extending its lease, which expires on time", async () => {
    const { store, advance } = await setup();
    expect(await store.claim(["a"], 10, 1)).toEqual([true]);
    advance(5_000);
    expect(await store.claim(["a"], 10, 1)).toEqual([false]);
    advance(4_999);
    expect(await store.claim(["a"], 10, 1)).toEqual([false]);
    advance(1);
    expect(await store.claim(["a"], 10, 1)).toEqual([true]);
  });

  it("wins an expired key again and a released key at once, and releases a key nobody holds", async () => {
    const { store, advance } = await setup();
    expect(await store.claim(["expired", "released"], 60, 2)).toEqual([true, true]);
    await store.release(["released"]);
    expect(await store.claim(["expired", "released"], 60, 2)).toEqual([false, true]);
    advance(60_000);
    expect(await store.claim(["expired"], 60, 1)).toEqual([true]);
    await expect(store.release(["nobody"])).resolves.toBeUndefined();
    expect(await store.claim(["nobody"], 60, 1)).toEqual([true]);
  });

  it("wins free keys in the order given, up to the limit", async () => {
    const { store } = await setup();
    expect(await store.claim(["a1", "a2", "a3", "a4", "a5"], 60, 2)).toEqual([true, true, false, false, false]);
    expect(await store.claim(["b2"], 60, 1)).toEqual([true]);
    expect(await store.claim(["b1", "b2", "b3", "b4", "b5"], 60, 2)).toEqual([true, false, true, false, false]);
    expect(await store.claim(["c1", "c2"], 60, 0)).toEqual([false, false]);
    expect(await store.claim(["c1", "c2"], 60, 1000)).toEqual([true, true]);
  });

  it("takes a limit beyond the range of a 32-bit integer", async () => {
    const { store } = await setup();
    expect(await store.claim(["a", "b"], 60, 2 ** 31)).toEqual([true, true]);
    expect(await store.claim(["b", "c"], 60, Number.MAX_SAFE_INTEGER)).toEqual([false, true]);
  });

  it("lets only the first of two equal keys in one call win", async () => {
    const { store } = await setup();
    expect(await store.claim(["a", "a", "b"], 60, 10)).toEqual([true, false, true]);
    expect(await store.claim(["c", "c", "d"], 60, 1)).toEqual([true, false, false]);
    expect(await store.claim(["d"], 60, 1)).toEqual([true]);
    // A repeated key keeps its first position, so it is tried before the keys between its copies.
    expect(await store.claim(["e", "f", "e"], 60, 1)).toEqual([true, false, false]);
    expect(await store.claim(["f"], 60, 1)).toEqual([true]);
  });

  it("reads the keys when called, so a caller that changes its array afterwards changes nothing", async () => {
    const { store } = await setup();
    const keys = ["a", "b"];
    const claimed = store.claim(keys, 60, 1);
    keys.reverse();
    expect(await claimed).toEqual([true, false]);
    const released = ["other"];
    const releasing = store.release(released);
    released[0] = "a";
    await releasing;
    expect(await store.claim(["a", "b"], 60, 2)).toEqual([false, true]);
  });

  it("answers an empty list with an empty list", async () => {
    const { store } = await setup();
    expect(await store.claim([], 60, 10)).toEqual([]);
    await expect(store.release([])).resolves.toBeUndefined();
  });

  it("never lets two of twenty concurrent claims win the same key", async () => {
    const { store } = await setup();
    const keys = Array.from({ length: 10 }, (_, i) => `key-${String(i)}`);
    const claims = await Promise.all(Array.from({ length: 20 }, () => store.claim(keys, 60, 10)));
    const wins = keys.map((_, i) => claims.filter(result => result[i]).length);
    expect(wins).toEqual(keys.map(() => 1));
  });

  it("leaves concurrent claims and releases in a state that their order explains", async () => {
    const { store } = await setup();
    const calls = await Promise.all([store.claim(["a"], 60, 1), store.release(["a"]), store.claim(["a"], 60, 1)]);
    expect(calls).toEqual([[true], undefined, [true]]);
    expect(await store.claim(["a"], 60, 1)).toEqual([false]);
  });

  it("refuses a key that is not well-formed text or holds a NUL as invalid, and writes nothing", async () => {
    const { store } = await setup();
    for (const [index, bad] of ["bad-\ud800", "bad-\u0000"].entries()) {
      const fine = `fine-${String(index)}`;
      for (const call of [() => store.claim([fine, bad], 60, 2), () => store.release([fine, bad])]) {
        const refused = call();
        await expect(refused).rejects.toBeInstanceOf(QuasitError);
        await expect(refused).rejects.toMatchObject({ code: codes.invalid });
      }
      expect(await store.claim([fine], 60, 1)).toEqual([true]);
      await expect(store.release([fine, bad])).rejects.toMatchObject({ code: codes.invalid });
      expect(await store.claim([fine], 60, 1)).toEqual([false]);
    }
  });

  it("tells apart keys that differ by case, trailing space or normalisation form, and takes long keys", async () => {
    const { store } = await setup();
    const keys = ["key", "Key", "key ", "é", "é", 'a,"{b}\\', "\u{1f600}".repeat(512)];
    expect(await store.claim(keys, 60, keys.length)).toEqual(keys.map(() => true));
    for (const key of keys) expect(await store.claim([key], 60, 1)).toEqual([false]);
  });
}
