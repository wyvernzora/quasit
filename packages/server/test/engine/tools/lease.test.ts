import { expect, test } from "vitest";

import { compileSchema, inMemoryLeaseStore, type Json, type JsonObject, reportedError } from "@quasit/core";

import { claimContract, leaseTools, releaseContract } from "../../../src/engine/tools/lease.js";

const contracts = { claim: compileSchema(claimContract.input), release: compileSchema(releaseContract.input) };
const many = (length: number) => Array.from({ length }, (_, index) => ({ key: String(index) }));
const claiming = (given: JsonObject) => ({ entries: [{ key: "k" }], ttlSeconds: 60, ...given });
const keyed = (key: string) => claiming({ entries: [{ key }] });

test.each<["claim" | "release", JsonObject, JsonObject]>([
  ["claim", claiming({ entries: many(1000) }), claiming({ entries: many(1001) })],
  ["claim", keyed("a".repeat(512)), keyed("a".repeat(513))],
  ["claim", keyed("\u{1f600}".repeat(512)), keyed("")],
  ["claim", claiming({ ttlSeconds: 1 }), claiming({ ttlSeconds: 0 })],
  ["claim", claiming({ ttlSeconds: 604800 }), claiming({ ttlSeconds: 604801 })],
  ["claim", claiming({ ttlSeconds: 2 }), claiming({ ttlSeconds: 1.5 })],
  ["claim", claiming({ limit: 0 }), claiming({ limit: -1 })],
  ["claim", claiming({ limit: 1000 }), claiming({ limit: 1001 })],
  ["claim", claiming({}), claiming({ extra: true })],
  ["claim", claiming({ entries: [{ key: "k", value: 1 }] }), claiming({ entries: [{ key: "k", extra: 1 }] })],
  ["release", { keys: ["k"] }, { keys: [""] }],
  ["release", { keys: many(1000).map(({ key }) => key) }, { keys: many(1001).map(({ key }) => key) }],
  ["release", { keys: [] }, { keys: [], extra: 1 }],
])("lease/%s takes what is within its bounds and refuses what is just past them", (name, within, past) => {
  expect([contracts[name](within), contracts[name](past)]).toEqual([true, false]);
});

/** The two tools over a store of their own. */
function called() {
  const [claim, release] = leaseTools(inMemoryLeaseStore());
  const during = { signal: new AbortController().signal } as never;
  return {
    claim: (entries: Json, limit?: number) =>
      claim?.execute({ entries, ttlSeconds: 60, ...(limit !== undefined && { limit }) }, during),
    release: (keys: string[]) => release?.execute({ keys }, during),
  };
}

test("a claim gives the value of each entry that it won, or its key, up to the limit", async () => {
  const { claim, release } = called();
  await claim([{ key: "k1" }, { key: "k3" }]);
  const entries = ["k1", "k2", "k3", "k4", "k5"].map(key => ({ key, value: "value of " + key }));
  expect(await claim(entries, 2)).toEqual({ claimed: ["value of k2", "value of k4"] });
  const given = [null, false, 0, "", [1, "two"], { nested: { list: [true] } }];
  const valued = given.map((value, index) => ({ key: "given-" + String(index), value }));
  expect(await claim([{ key: "k5" }, ...valued])).toEqual({ claimed: ["k5", ...given] });
  expect(await release(["k5", "nobody's"])).toEqual({});
  expect(await claim([{ key: "k4" }, { key: "k5" }])).toEqual({ claimed: ["k5"] });
});

test("a key that is not valid text is told to the caller without quoting it, and nothing is claimed", async () => {
  const { claim, release } = called();
  for (const answering of [claim([{ key: "fine" }, { key: "a\u0000b" }]), release(["fine", "a\u0000b"])]) {
    const error: unknown = await answering?.catch((thrown: unknown) => thrown);
    expect(reportedError(error)).toBe("A lease key is not valid text: it holds a NUL or an unpaired surrogate.");
  }
  expect(await claim([{ key: "fine" }])).toEqual({ claimed: ["fine"] });
});
