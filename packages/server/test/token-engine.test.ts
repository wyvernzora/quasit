import { expect, onTestFinished, test, vi } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { createEngine, inMemoryKeyValueStore, inMemoryRunStore, type TaskDriver } from "@quasit/core";
import { taskFormats } from "@quasit/server";

import { countedRuns } from "../src/token-counter.js";
import { tokensKeeper } from "../src/token-counts.js";

import { inference, serverWorkspace } from "./server-workspace.js";

/**
 * Stands in for the inference driver: a task of model `fake/<n>` reports `n` tokens, calls its `child` tool when it
 * has one, and fails after reporting them when its model is `fake/<n>/fail`.
 */
const tokenDriver: TaskDriver = {
  versions: [1],
  close: () => Promise.resolve(),
  open({ payload }, _contract, invocation) {
    const [, tokens, fails] = (payload.model as string).split("/");
    return Promise.resolve({
      async run() {
        const totalTokens = Number(tokens);
        invocation.emit({ type: "usage", usage: { complete: false, totalTokens } });
        if (invocation.tools.some(tool => tool.name === "child")) await invocation.call("child", {}).catch(() => ({}));
        if (fails) throw new Error("planted");
        return {};
      },
      dispose: () => Promise.resolve(),
    });
  },
};

test("a nested call's tokens count once, under its own name, as each finished event holds only its own", async () => {
  const workspace = await serverWorkspace({
    "tasks/parent/task.yaml": inference("fake/300", "tools: [{ alias: child, target: child }]\n"),
    "tasks/parent/task.md": "Ask the child.\n",
    "tasks/child/task.yaml": inference("fake/50/fail"),
    "tasks/child/task.md": "Answer.\n",
  });
  // Every event falls in one hour.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-27T09:30:00.000Z"));
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const runs = inMemoryRunStore();
  const keyValues = inMemoryKeyValueStore();
  const counting = countedRuns(runs, tokensKeeper(keyValues), vi.fn());
  const engine = createEngine({
    tasks: filesystemCatalog(taskFormats, workspace),
    drivers: { inference: tokenDriver },
    tools: [],
    policy: () => true,
    history: { store: counting.store, canRead: () => true, capture: () => true },
  });
  onTestFinished(() => engine.close({ cancel: true }));
  const { runId } = await engine.invoke("parent", {});
  const trace = await runs.read(runId);
  const usages = trace?.events.flatMap(event => (event.type === "finished" ? [event.usage?.totalTokens] : []));
  // The child finishes first; the parent's own usage leaves the child's out.
  expect(usages).toEqual([50, 300]);
  await counting.drain();
  const entries = await keyValues.list("quasit/tokens", { limit: 10 });
  expect(entries).toEqual([{ key: "2026-12-27T09:00:00.000Z", value: { parent: 300, child: 50 } }]);
});
