import { expect, test } from "vitest";

import { inMemoryKeyValueStore } from "@quasit/core";

import { emptySettings } from "../../src/settings/document.js";
import { settingsKeeper } from "../../src/settings/keeper.js";

test("of two writes made on one version while the store is slow to read, exactly one applies", async () => {
  const store = inMemoryKeyValueStore();
  const gate = Promise.withResolvers<undefined>();
  const get = store.get.bind(store);
  // Every read waits until both writes have been asked for, so writes that did not wait for each other read alike.
  store.get = async (...args) => {
    await gate.promise;
    return get(...args);
  };
  const keeper = settingsKeeper(store);
  const server = { captureConversation: true };
  const first = keeper.replace(0, emptySettings());
  const second = keeper.replace(0, { ...emptySettings(), server });
  gate.resolve(undefined);
  expect(await Promise.all([first, second])).toEqual([{ version: 1, settings: emptySettings() }, undefined]);
  expect(await keeper.read()).toEqual({ version: 1, settings: emptySettings() });
});
