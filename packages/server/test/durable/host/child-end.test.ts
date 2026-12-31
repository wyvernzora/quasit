import { expect, vi } from "vitest";

import type { HostTool } from "@quasit/core";

import { longGraceMs, promptly, shutDowns } from "../../support/durable/closing.ts";
import { savedBody } from "../../support/durable/forged.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { outline, patience, statusOf } from "../../support/durable/hosted.ts";
import { gate } from "../../support/durable/library.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { outputOfRun, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import type { Handler } from "../../support/durable/world.ts";

/** Goes on until it is stopped. */
const child: Handler = ({ signal }) =>
  new Promise((_, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("stopped"));
    });
  });

/** A run whose root goes on after its child ran out of time, with the disposal of that child held. */
async function heldChild(durable: DurableWorker) {
  const heard = vi.fn();
  const root: Handler = async ({ call }) => {
    const ended = await settled(call("child", {}));
    heard();
    return { child: ended, own: await call("own_read", {}) };
  };
  const read = vi.fn<HostTool["execute"]>(() => Promise.resolve({ from: "own/read" }));
  const server = {
    connections: scripted({}).connections,
    tools: [toolOf("own/read", { execute: read })],
    policy: () => true,
    checkOwner: () => Promise.resolve(),
  };
  const tasks = [taskOf("root", ["child", "own/read"]), taskOf("child", [], { limits: { timeoutMs: 500 } })];
  const held = gate();
  const id = await startSourced(durable, server, tasks, { handlers: { root, child }, disposing: held.pass });
  await expect.poll(held.come, patience).toBe(1);
  await expect.poll(() => heard.mock.calls, patience).toHaveLength(1);
  // What the root goes on with is stored after the close of the child, and nothing of it is done.
  await expect.poll(() => outline(durable.database, id), patience).toEqual(whileHeld);
  expect(read).not.toHaveBeenCalled();
  return { id, held, heard, read };
}

const whileHeld = [
  "0 4",
  ...["1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:open", "4 4:4:0/0:enter", "5 4:4:0/0:close"],
  "6 4:4:0/1:call",
];

durableTest("a root hears its child's end while that is disposed, and calls only after that", async ({ durable }) => {
  const { id, held, heard, read } = await heldChild(durable);
  held.open();
  await expect(outputOfRun(durable, id)).resolves.toEqual({
    child: { refused: "without a reason" },
    own: { from: "own/read" },
  });
  expect(heard).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(await outline(durable.database, id)).toEqual([...whileHeld, "7 4:4:0/1:result", "8 4:4:0:close"]);
  const close = await savedBody({ id, step: 5, head: { kind: "close", path: "0/0" } });
  expect(close).toMatchObject({ status: "failed", error: "timeout" });
});

durableTest("a close waits for the disposal of a child that was left, and leaves its run", async ({ durable }) => {
  const { id, held, read } = await heldChild(durable);
  const shutDown = shutDowns();
  const closed = durable.runs().close(longGraceMs);
  // Long enough for a close that waits for nothing to end.
  expect(await outline(durable.database, id)).toEqual(whileHeld);
  expect(shutDown).not.toHaveBeenCalled();
  held.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  expect(await outline(durable.database, id)).toEqual(whileHeld);
  expect(read).not.toHaveBeenCalled();
  await durable.launch();
  durable.runs().ready();
  // What the root had called has no result.
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(read).not.toHaveBeenCalled();
});
