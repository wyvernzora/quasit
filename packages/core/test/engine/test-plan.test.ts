import { expect, it } from "vitest";

import { codes, type InvokeOptions, type JsonObject } from "@quasit/core";

import { testEngine } from "../support/served/engine.js";
import { callThrough, counted, task } from "../support/test-run.js";

it("refuses an inherited test that is no plan before the run is admitted, and reads it once", async () => {
  const host = counted("store/get");
  const root = task("root", [{ alias: "host", target: "store/get" }]);
  const { engine, opened } = testEngine([root], { root: callThrough }, { tools: [host] });
  let reads = 0;
  const options = Object.create({
    get test() {
      reads++;
      return null;
    },
  }) as InvokeOptions;
  await expect(engine.start("root", { alias: "host", args: {} }, options)).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(reads).toBe(1);
  expect(opened).toEqual([]);
  expect(host.execute).not.toHaveBeenCalled();
});

it("matches a recorded input whatever the order of its keys or the sign of a zero, with the binding's pins", async () => {
  const host = counted("store/get", { type: "object", properties: { namespace: {}, nested: {}, n: {} } });
  const pinned = [{ alias: "get", target: "store/get", with: { namespace: "n" } }];
  const { engine } = testEngine([task("root", pinned)], { root: callThrough }, { tools: [host] });
  const recorded = { namespace: "n", nested: { x: [1, { y: 2 }], z: null }, n: 0 };
  const answers = { "store/get": [{ input: recorded, output: { pinned: 1 } }] };
  const run = (args: JsonObject) => engine.invoke("root", { alias: "get", args }, { test: { answers } });
  const reordered = { n: -0, nested: { z: null, x: [1, { y: 2 }] } };
  await expect(run(reordered)).resolves.toMatchObject({ output: { out: { pinned: 1 } } });
  await expect(run({ ...reordered, nested: { z: null, x: [{ y: 2 }, 1] } })).rejects.toMatchObject({
    code: codes.tool,
  });
  expect(host.execute).not.toHaveBeenCalled();
});
