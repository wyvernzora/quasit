import { expect, it, vi } from "vitest";

import { inMemoryKeyValueStore } from "@quasit/core";

import type { CloseResult } from "../../../dist/durable/closing.js";
import { openDurableHost } from "../../../dist/durable/host/open.js";
import type { DurableRuns } from "../../../dist/durable/runs.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { builtRing } from "../../support/durable/built-ring.ts";
import { readyConnections } from "../../support/durable/ready-connections.ts";
import { contentHost } from "../../support/durable/sending.ts";

const host = {
  keys: builtRing,
  db: { query: vi.fn() },
  revisions: { read: () => Promise.resolve([]) },
  connections: readyConnections({ acquire: vi.fn() }),
  changes: contentHost,
  keyValues: inMemoryKeyValueStore(),
  policy: toolPolicy,
  log: () => undefined,
};

/** A host over these runs, and the close of its sandboxes. */
function hostOver(runs: () => Promise<DurableRuns>) {
  const closeSandboxes = vi.fn(() => Promise.resolve());
  const sandboxes = () => ({ versions: [1], open: vi.fn(), close: closeSandboxes });
  return { closeSandboxes, opened: openDurableHost(host, { url: "" }, { runs, sandboxes }) };
}

it("a close ends the sandboxes once the runs have closed, and a later one is that but for its grace", async () => {
  const closed = Promise.withResolvers<CloseResult>();
  const close = vi.fn(() => closed.promise);
  const { closeSandboxes, opened } = hostOver(() => Promise.resolve({ close } as unknown as DurableRuns));
  const runs = await opened;
  const first = runs.close(5);
  expect(runs.close(0)).toBe(first);
  expect(close.mock.calls).toEqual([[5], [0]]);
  await new Promise(setImmediate);
  expect(closeSandboxes).not.toHaveBeenCalled();
  closed.resolve({ status: "abandoned", count: 2 });
  expect(await first).toEqual({ status: "abandoned", count: 2 });
  expect(closeSandboxes).toHaveBeenCalledOnce();
});

it("a host that cannot open its runs leaves no sandboxes", async () => {
  const failure = new Error("refused");
  const { closeSandboxes, opened } = hostOver(() => Promise.reject(failure));
  await expect(opened).rejects.toBe(failure);
  expect(closeSandboxes).toHaveBeenCalledOnce();
});
