import { expect, it, vi } from "vitest";

import { codes, inMemoryCatalog } from "@quasit/core";

import { failure } from "./run-failure.js";
import { callThrough, task, testEngine } from "./test-run-fixture.js";

it("reads a run's tasks, nested ones included, from the run's own catalog, once, and every other run's from the engine's", async () => {
  const { engine, opened } = testEngine([task("root", [{ alias: "child", target: "child" }]), task("child")], {
    root: callThrough,
    added: callThrough,
  });
  const own = inMemoryCatalog([task("added", [{ alias: "inner", target: "inner" }]), task("inner")]);
  const snapshot = vi.spyOn(own, "snapshot");
  const { output } = await engine.invoke("added", { alias: "inner", args: {} }, { tasks: own });
  expect(output).toEqual({ out: { ran: "inner" } });
  expect(snapshot).toHaveBeenCalledOnce();
  expect(opened).toEqual(["added", "inner"]);
  expect((await failure(engine.invoke("added", { alias: "inner", args: {} }))).code).toBe(codes.unavailable);
  const base = await engine.invoke("root", { alias: "child", args: {} });
  expect(base.output).toEqual({ out: { ran: "child" } });
  expect((await failure(engine.invoke("root", { alias: "child", args: {} }, { tasks: own }))).code).toBe(
    codes.unavailable,
  );
});
