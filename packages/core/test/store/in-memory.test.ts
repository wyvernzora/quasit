import { describe, expect, it } from "vitest";

import {
  codes,
  inMemoryCatalog,
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  inMemoryRunStore,
  inMemorySecretStore,
  inMemoryTriggerStore,
  type Json,
} from "@quasit/core";

import { keyValueStoreContract } from "../../../../test/contracts/key-value-store.js";
import { leaseStoreContract } from "../../../../test/contracts/lease-store.js";
import { readOnlyCallsContract } from "../../../../test/contracts/read-only-calls.js";
import { taskCatalogContract } from "../../../../test/contracts/task-catalog.js";
import { runStoreContract } from "../../../../test/contracts/run-store.js";
import { secretStoreContract } from "../../../../test/contracts/secret-store.js";
import { triggerStoreContract } from "../../../../test/contracts/trigger-store.js";

function task(revision: string) {
  return {
    revision,
    manifest: {
      name: "example",
      description: revision,
      driver: "test",
      input: { type: "object" },
      output: { type: "object" },
    },
    artifact: { version: 1, payload: { instructions: revision } },
  };
}

describe("inMemoryCatalog", () => {
  taskCatalogContract(() => {
    const initial = task("first");
    const tasks = [initial];
    return {
      catalog: inMemoryCatalog(tasks),
      name: initial.manifest.name,
      edit() {
        initial.manifest.input.type = "string";
        initial.artifact.payload.instructions = "changed";
        tasks[0] = task("second");
        return Promise.resolve();
      },
    };
  });

  it("names the commit it was given in every snapshot, and none when given none", async () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    expect(await inMemoryCatalog([task("one")], commit).snapshot()).toMatchObject({ commit });
    expect(await inMemoryCatalog([task("one")]).snapshot()).not.toHaveProperty("commit");
  });

  it("rejects duplicate names", async () => {
    await expect(inMemoryCatalog([task("one"), task("two")]).snapshot()).rejects.toThrow("Duplicate task");
  });
});

describe("inMemoryRunStore", () => {
  runStoreContract(inMemoryRunStore);
  readOnlyCallsContract(() => inMemoryRunStore());
});

describe("inMemoryTriggerStore", () => {
  triggerStoreContract(inMemoryTriggerStore);
});

describe("inMemoryLeaseStore", () => {
  leaseStoreContract(() => {
    let clock = 1_000_000;
    return {
      store: inMemoryLeaseStore(() => clock),
      advance(ms) {
        clock += ms;
      },
    };
  });
});

describe("inMemorySecretStore", () => {
  secretStoreContract(() => {
    let clock = 1_000_000;
    return {
      store: inMemorySecretStore(() => clock),
      advance(ms) {
        clock += ms;
      },
      now: () => clock,
    };
  });
});

describe("inMemoryKeyValueStore", () => {
  keyValueStoreContract(() => {
    let clock = 1_000_000;
    return {
      store: inMemoryKeyValueStore(() => clock),
      advance(ms) {
        clock += ms;
      },
    };
  });

  // The store exposes nothing for this, so a clock moved back shows whether an expired entry was still kept.
  it("removes expired entries of every namespace when any key is set", async () => {
    let clock = 1_000_000;
    const store = inMemoryKeyValueStore(() => clock);
    await store.set("one", "expired", 1, 1);
    clock += 1_000;
    await store.set("two", "trigger", 2);
    clock -= 1_000;
    expect(await store.get("one", "expired")).toBeUndefined();
    expect(await store.get("two", "trigger")).toEqual({ value: 2 });
  });

  it("removes nothing when a set is refused or its value cannot be serialised", async () => {
    let clock = 1_000_000;
    const store = inMemoryKeyValueStore(() => clock);
    await store.set("ns", "expired", 1, 1);
    clock += 1_000;
    let deep: Json = [];
    for (let depth = 0; depth < 1_000_000; depth++) {
      deep = [deep];
    }
    const loose = store.set.bind(store) as (...args: unknown[]) => Promise<void>;
    await expect(loose("ns", "key", undefined)).rejects.toMatchObject({ code: codes.invalid });
    await expect(loose("ns", "key", 1, Number.NaN)).rejects.toMatchObject({ code: codes.invalid });
    await expect(store.set("ns", "key", deep)).rejects.toBeInstanceOf(RangeError);
    clock -= 1_000;
    expect(await store.get("ns", "expired")).toEqual({ value: 1 });
    expect(await store.get("ns", "key")).toBeUndefined();
  });
});
