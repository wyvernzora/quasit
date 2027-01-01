import { expect, it } from "vitest";

import { codes, type Json, type KeyValueStore, QuasitError } from "@quasit/core";

/** A store built on a clock that only `advance` moves, by milliseconds. */
export interface KeyValueSetup {
  readonly store: KeyValueStore;
  readonly advance: (ms: number) => void;
}

async function keys(store: KeyValueStore, namespace: string, options: Parameters<KeyValueStore["list"]>[1]) {
  return (await store.list(namespace, options)).map(entry => entry.key);
}

/** The part that a database whose collation is not that of code points can fail. */
export function listsInCodePointOrder(setup: () => KeyValueSetup | Promise<KeyValueSetup>) {
  it("lists in code point order, which differs from UTF-16 code unit order", async () => {
    const { store } = await setup();
    const ordered = ["", "A", "a", "é", "～", "\u{1f600}", "\u{1f600}a"];
    for (const key of [...ordered].reverse()) await store.set("ns", key, null);
    expect(await keys(store, "ns", { limit: 10 })).toEqual(ordered);
    expect(await keys(store, "ns", { after: "～", limit: 10 })).toEqual(["\u{1f600}", "\u{1f600}a"]);
    expect(await keys(store, "ns", { after: "\u{1f600}", limit: 10 })).toEqual(["\u{1f600}a"]);
  });
}

/** Supply a fresh store per test. Adapters may use Vitest cleanup hooks for temporary resources. */
export function keyValueStoreContract(setup: () => KeyValueSetup | Promise<KeyValueSetup>) {
  it("round-trips every kind of JSON value", async () => {
    const { store } = await setup();
    const values: Json[] = [
      null,
      false,
      true,
      0,
      -1.5,
      "",
      "nul \u0000 inside",
      [],
      [1, "two", null],
      {},
      { nested: { list: [{ deep: true }], text: "x" }, empty: [] },
    ];
    for (const [index, value] of values.entries()) await store.set("ns", `k${String(index)}`, value);
    for (const [index, value] of values.entries())
      expect(await store.get("ns", `k${String(index)}`)).toEqual({ value });
  });

  it("answers a missing key with undefined, and an overwrite replaces the value", async () => {
    const { store } = await setup();
    expect(await store.get("ns", "missing")).toBeUndefined();
    await store.set("ns", "a", { first: true });
    await store.set("ns", "a", ["second"]);
    expect(await store.get("ns", "a")).toEqual({ value: ["second"] });
  });

  it("keeps an entry until the instant its expiry is reached, in get and in list", async () => {
    const { store, advance } = await setup();
    await store.set("ns", "a", 1, 10);
    await store.set("ns", "b", 2);
    advance(9_999);
    expect(await store.get("ns", "a")).toEqual({ value: 1 });
    expect(await keys(store, "ns", { limit: 10 })).toEqual(["a", "b"]);
    advance(1);
    expect(await store.get("ns", "a")).toBeUndefined();
    expect(await keys(store, "ns", { limit: 10 })).toEqual(["b"]);
  });

  it("counts a time-to-live from the call to set, not from when the write is done", async () => {
    const { store, advance } = await setup();
    const writing = store.set("ns", "k", 1, 1);
    advance(1_000);
    await writing;
    expect(await store.get("ns", "k")).toBeUndefined();
  });

  it("replaces the expiry with every set", async () => {
    const { store, advance } = await setup();
    await store.set("ns", "permanent", 1, 10);
    await store.set("ns", "permanent", 2);
    await store.set("ns", "longer", 1, 10);
    await store.set("ns", "longer", 2, 30);
    await store.set("ns", "shorter", 1, 30);
    await store.set("ns", "shorter", 2, 10);
    advance(10_000);
    expect(await store.get("ns", "permanent")).toEqual({ value: 2 });
    expect(await store.get("ns", "longer")).toEqual({ value: 2 });
    expect(await store.get("ns", "shorter")).toBeUndefined();
    advance(20_000);
    expect(await store.get("ns", "longer")).toBeUndefined();
    advance(1_000_000_000);
    expect(await store.get("ns", "permanent")).toEqual({ value: 2 });
  });

  it("lets a zero time-to-live replace a live value, so the key is then gone", async () => {
    const { store } = await setup();
    await store.set("ns", "k", 1);
    await store.set("ns", "k", 2, 0);
    expect(await store.get("ns", "k")).toBeUndefined();
    expect(await keys(store, "ns", { limit: 10 })).toEqual([]);
  });

  it("expires a fractional time-to-live at its fractional instant", async () => {
    const { store, advance } = await setup();
    await store.set("ns", "k", 1, 1.5);
    advance(1_499);
    expect(await store.get("ns", "k")).toEqual({ value: 1 });
    advance(1);
    expect(await store.get("ns", "k")).toBeUndefined();
  });

  it("keeps namespaces apart in get, delete and list", async () => {
    const { store } = await setup();
    await store.set("one", "key", "in one");
    await store.set("two", "key", "in two");
    await store.set("one", "other", "only in one");
    expect(await store.get("one", "key")).toEqual({ value: "in one" });
    expect(await store.get("two", "key")).toEqual({ value: "in two" });
    expect(await store.get("two", "other")).toBeUndefined();
    expect(await keys(store, "two", { limit: 10 })).toEqual(["key"]);
    await store.delete("one", "key");
    expect(await store.get("one", "key")).toBeUndefined();
    expect(await store.get("two", "key")).toEqual({ value: "in two" });
    expect(await keys(store, "one", { limit: 10 })).toEqual(["other"]);
  });

  it("lists by literal prefix, so %, _ and a backslash match only themselves", async () => {
    const { store } = await setup();
    for (const key of ["a%b", "a%c", "axb", "a_b", "ayb", "a\\b", "a\\\\b", "b", ""]) await store.set("ns", key, key);
    expect(await keys(store, "ns", { prefix: "a%", limit: 10 })).toEqual(["a%b", "a%c"]);
    expect(await keys(store, "ns", { prefix: "a_", limit: 10 })).toEqual(["a_b"]);
    expect(await keys(store, "ns", { prefix: "a\\", limit: 10 })).toEqual(["a\\\\b", "a\\b"]);
    expect(await keys(store, "ns", { prefix: "", limit: 10 })).toHaveLength(9);
    expect(await store.list("ns", { prefix: "b", limit: 10 })).toEqual([{ key: "b", value: "b" }]);
  });

  listsInCodePointOrder(setup);

  it("lists after a key exclusively and up to the limit, so paging yields each key once", async () => {
    const { store } = await setup();
    const all = Array.from({ length: 23 }, (_, i) => `item-${String(i).padStart(2, "0")}`);
    for (const key of all) await store.set("ns", key, key);
    await store.set("ns", "other", 0);
    expect(await keys(store, "ns", { prefix: "item-", after: "item-05", limit: 2 })).toEqual(["item-06", "item-07"]);
    expect(await keys(store, "ns", { prefix: "item-", limit: 0 })).toEqual([]);
    const paged: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await keys(store, "ns", { prefix: "item-", ...(after === undefined ? {} : { after }), limit: 5 });
      if (!page.length) break;
      paged.push(...page);
      after = page.at(-1);
    }
    expect(paged).toEqual(all);
  });

  it("lists after the empty key by leaving out the empty key and nothing else", async () => {
    const { store } = await setup();
    for (const key of ["", "\u0001", "a"]) await store.set("ns", key, key);
    expect(await keys(store, "ns", { after: "", limit: 10 })).toEqual(["\u0001", "a"]);
  });

  it("deletes a key, and deleting a missing key succeeds", async () => {
    const { store } = await setup();
    await store.set("ns", "a", 1);
    await store.delete("ns", "a");
    expect(await store.get("ns", "a")).toBeUndefined();
    expect(await keys(store, "ns", { limit: 10 })).toEqual([]);
    await expect(store.delete("ns", "missing")).resolves.toBeUndefined();
  });

  it("stores a copy of the value passed and returns fresh copies", async () => {
    const { store } = await setup();
    const value = { list: [1], inner: { a: 1 } };
    const setting = store.set("ns", "a", value);
    value.list.push(2);
    await setting;
    value.inner.a = 2;
    const read = await store.get("ns", "a");
    expect(read).toEqual({ value: { list: [1], inner: { a: 1 } } });
    (read?.value as { list: number[] }).list.push(3);
    const [listed] = await store.list("ns", { limit: 1 });
    (listed?.value as { list: number[] }).list.push(4);
    expect(await store.get("ns", "a")).toEqual({ value: { list: [1], inner: { a: 1 } } });
    expect(await store.list("ns", { limit: 1 })).toEqual([{ key: "a", value: { list: [1], inner: { a: 1 } } }]);
  });

  // The interface is public, so untyped callers can pass what its types forbid.
  type Loose = Record<"get" | "set" | "delete" | "list", (...args: unknown[]) => Promise<unknown>>;

  async function refusesAll(store: KeyValueStore, calls: ((loose: Loose) => Promise<unknown>)[]) {
    for (const call of calls) {
      const refused = call(store as unknown as Loose);
      await expect(refused).rejects.toBeInstanceOf(QuasitError);
      await expect(refused).rejects.toMatchObject({ code: codes.invalid });
    }
    expect(await store.list("ns", { limit: 10 })).toEqual([{ key: "kept", value: 1 }]);
  }

  it("refuses a value that JSON has no text for and a time-to-live that is not a finite number", async () => {
    const { store } = await setup();
    await store.set("ns", "kept", 1);
    await refusesAll(store, [
      loose => loose.set("ns", "kept", undefined),
      loose => loose.set("ns", "kept", () => 2),
      loose => loose.set("ns", "other", undefined),
      ...[Number.NaN, Infinity, -Infinity, "60", null].map(ttl => (loose: Loose) => loose.set("ns", "kept", 2, ttl)),
    ]);
  });

  it("refuses a limit that is not a non-negative safe integer", async () => {
    const { store } = await setup();
    await store.set("ns", "kept", 1);
    await refusesAll(
      store,
      [-1, 2.5, Number.NaN, Infinity, 1e20, "1", undefined].map(limit => loose => loose.list("ns", { limit })),
    );
  });

  it("refuses a namespace, key, prefix or after that is not a string", async () => {
    const { store } = await setup();
    await store.set("ns", "kept", 1);
    const calls = [undefined, null, 1, {}].flatMap(bad => [
      (loose: Loose) => loose.set(bad, "kept", 2),
      (loose: Loose) => loose.set("ns", bad, 2),
      (loose: Loose) => loose.get(bad, "kept"),
      (loose: Loose) => loose.get("ns", bad),
      (loose: Loose) => loose.delete(bad, "kept"),
      (loose: Loose) => loose.delete("ns", bad),
      (loose: Loose) => loose.list(bad, { limit: 1 }),
      ...(bad === undefined
        ? []
        : [
            (loose: Loose) => loose.list("ns", { prefix: bad, limit: 1 }),
            (loose: Loose) => loose.list("ns", { after: bad, limit: 1 }),
          ]),
    ]);
    await refusesAll(store, calls);
  });

  it("refuses a namespace, key, prefix or after that is not well-formed text or holds a NUL", async () => {
    const { store } = await setup();
    for (const bad of ["bad-\ud800", "\udc00", "bad-\u0000"]) {
      const calls = [
        () => store.set(bad, "key", 1),
        () => store.set("ns", bad, 1),
        () => store.get(bad, "key"),
        () => store.get("ns", bad),
        () => store.delete(bad, "key"),
        () => store.delete("ns", bad),
        () => store.list(bad, { limit: 1 }),
        () => store.list("ns", { prefix: bad, limit: 1 }),
        () => store.list("ns", { after: bad, limit: 1 }),
      ];
      for (const call of calls) {
        const refused = call();
        await expect(refused).rejects.toBeInstanceOf(QuasitError);
        await expect(refused).rejects.toMatchObject({ code: codes.invalid });
      }
    }
    expect(await keys(store, "ns", { limit: 10 })).toEqual([]);
  });
}
