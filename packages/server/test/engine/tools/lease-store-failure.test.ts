import { expect, it } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  type JsonObject,
  type LeaseStore,
  QuasitError,
  reportedError,
  type TaskRevision,
} from "@quasit/core";

import { leaseTools } from "../../../src/engine/tools/lease.js";

const schema = { type: "object" };

/** A task named after the lease tool it is granted, as `lease`. */
function task(target: string): TaskRevision {
  return {
    revision: "v1",
    manifest: {
      name: target.replace("/", "-"),
      driver: "test",
      description: target,
      input: schema,
      output: schema,
      tools: [{ alias: "lease", target }],
    },
    artifact: { version: 1, payload: {} },
  };
}

it("fails a lease call whose store is unavailable with tool and no text, for both tools", async () => {
  const down = () => Promise.reject(new QuasitError(codes.unavailable, "Database request failed"));
  const store: LeaseStore = { claim: down, release: down };
  const calls: [string, JsonObject][] = [
    ["lease/claim", { entries: [{ key: "item" }], ttlSeconds: 60 }],
    ["lease/release", { keys: ["item"] }],
  ];
  const caught: unknown[] = [];
  const engine = createEngine({
    tasks: inMemoryCatalog(calls.map(([target]) => task(target))),
    drivers: {
      test: {
        versions: [1],
        open: (_, contract, { call }) =>
          Promise.resolve({
            async run() {
              const input = calls.find(([target]) => target.replace("/", "-") === contract.name)?.[1] ?? {};
              caught.push(await call("lease", input).catch((error: unknown) => error));
              return {};
            },
            dispose: () => Promise.resolve(),
          }),
        close: () => Promise.resolve(),
      },
    },
    policy: () => true,
    tools: leaseTools(store),
  });
  try {
    for (const [target] of calls) {
      await engine.invoke(target.replace("/", "-"), {});
    }
  } finally {
    await engine.close();
  }
  expect(caught).toHaveLength(2);
  for (const error of caught) {
    expect(error).toMatchObject({ code: codes.tool, message: "Tool failed: lease" });
    expect(reportedError(error)).toBeUndefined();
  }
});
