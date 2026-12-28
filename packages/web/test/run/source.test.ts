import { expect, test } from "vitest";

import { noSources, sourceFor, withSource } from "../../src/run/source.js";

test("a task named like a property every object has finds only a source that was loaded for it", () => {
  for (const task of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    expect(sourceFor(noSources, task)).toBeUndefined();
  }
  const kept = withSource(withSource(noSources, "__proto__", { loading: true }), "constructor", { error: "internal" });
  expect([sourceFor(kept, "__proto__"), sourceFor(kept, "constructor")]).toEqual([
    { loading: true },
    { error: "internal" },
  ]);
  expect(sourceFor(kept, "toString")).toBeUndefined();
});
