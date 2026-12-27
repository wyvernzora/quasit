import { expect, it } from "vitest";

import type { ListedSecret, SecretStore } from "@quasit/core";

export interface SecretSetup {
  readonly store: SecretStore;
  /** Move the store's clock forward. */
  readonly advance: (ms: number) => void;
  /** The store's clock now. */
  readonly now: () => number;
}

/** The keys of each secret listed, so that a key beside them, such as a value, fails the comparison. */
export const keysOf = (listed: readonly ListedSecret[]) => listed.map(secret => Object.keys(secret).sort());

/** Supply a fresh, empty store per test. Every value here is made up. */
export function secretStoreContract(setup: () => SecretSetup | Promise<SecretSetup>) {
  it("lists nothing at first, then each value set with the time it was set", async () => {
    const { store, now } = await setup();
    expect(await store.list()).toEqual([]);
    await store.set("tickets-token", "Bearer made-up-1");
    const listed = await store.list();
    expect(listed).toEqual([{ name: "tickets-token", updatedAt: now() }]);
    expect(keysOf(listed)).toEqual([["name", "updatedAt"]]);
    expect(JSON.stringify(listed)).not.toContain("made-up");
  });

  it("replaces a value and its time", async () => {
    const { store, advance, now } = await setup();
    await store.set("tickets-token", "made-up-1");
    advance(1_000);
    await store.set("tickets-token", "made-up-2");
    expect(await store.list()).toEqual([{ name: "tickets-token", updatedAt: now() }]);
    expect(await store.values()).toEqual(new Map([["tickets-token", "made-up-2"]]));
  });

  it("gives each value by name, and none for a name deleted", async () => {
    const { store } = await setup();
    expect(await store.values()).toEqual(new Map());
    await store.set("one", "made-up-1");
    await store.set("two", "made-up-2");
    await store.set("two", "made-up-3");
    await store.delete("one");
    await store.set("three", "made-up-4");
    expect(await store.values()).toEqual(
      new Map([
        ["two", "made-up-3"],
        ["three", "made-up-4"],
      ]),
    );
  });

  it("lists by name in code point order", async () => {
    const { store } = await setup();
    for (const name of ["b", "a_1", "B", "a-1", "0"]) await store.set(name, "made-up-" + name);
    expect((await store.list()).map(secret => secret.name)).toEqual(["0", "B", "a-1", "a_1", "b"]);
  });

  it("deletes a name, and deleting one that holds nothing is not an error", async () => {
    const { store } = await setup();
    await store.set("one", "made-up-1");
    await store.set("two", "made-up-2");
    await store.delete("one");
    await store.delete("missing");
    expect((await store.list()).map(secret => secret.name)).toEqual(["two"]);
  });
}
