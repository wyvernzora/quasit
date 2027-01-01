import { expect, it, vi } from "vitest";

import { codes, type HostTool } from "@quasit/core";

import { testEngine } from "../support/served/engine.js";
import { callThrough, counted, object, task } from "../support/test-run.js";

it("gives a run its own implementation of a host tool and leaves other runs with the engine's", async () => {
  const engineTool = counted("store/get");
  const own: HostTool = { contract: engineTool.contract, execute: () => Promise.resolve({ own: true }) };
  const { engine } = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    { root: callThrough },
    {
      tools: [engineTool],
    },
  );
  const input = { alias: "get", args: {} };
  await expect(engine.invoke("root", input, { tools: [own] })).resolves.toMatchObject({
    output: { out: { own: true } },
  });
  await expect(engine.invoke("root", input)).resolves.toMatchObject({
    output: { out: { from: "store/get", args: {} } },
  });
  expect(engineTool.execute).toHaveBeenCalledOnce();
  const other = { ...own, contract: { ...own.contract, output: { ...object, description: "changed" } } };
  const unknown = { ...own, contract: { ...own.contract, name: "store/put" } };
  for (const tools of [[other], [unknown]]) {
    await expect(engine.invoke("root", input, { tools })).rejects.toMatchObject({ code: codes.invalid });
  }
});

it("refuses a run's own tool with the engine tool's contract but another schema tier, and calls neither", async () => {
  const engineTool = counted("store/get");
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ own: true }));
  const foreign: HostTool = { contract: engineTool.contract, schemaTier: "foreign", execute };
  const { engine } = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    { root: callThrough },
    {
      tools: [engineTool],
    },
  );
  await expect(engine.invoke("root", { alias: "get", args: {} }, { tools: [foreign] })).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(execute).not.toHaveBeenCalled();
  expect(engineTool.execute).not.toHaveBeenCalled();
});
