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
  inference: { versions: [1], open: vi.fn(), close: vi.fn() },
  log: () => undefined,
};

/** A host over these runs, and how often it closed its sandboxes and what sends to models. */
function hostOver(runs: () => Promise<DurableRuns>) {
  const close = { sandboxes: vi.fn(() => Promise.resolve()), sender: vi.fn(() => Promise.resolve()) };
  const sandboxes = () => ({ versions: [1], open: vi.fn(), close: close.sandboxes });
  const sender = () => ({ send: vi.fn(), close: close.sender });
  const closed = () => [close.sandboxes.mock.calls.length, close.sender.mock.calls.length];
  return { closed, opened: openDurableHost(host, { url: "" }, { runs, sandboxes, sender }) };
}

it("a close ends what the host opened once the runs have closed, and a later one is that but for its grace", async () => {
  const closed = Promise.withResolvers<CloseResult>();
  const close = vi.fn(() => closed.promise);
  const { closed: ended, opened } = hostOver(() => Promise.resolve({ close } as unknown as DurableRuns));
  const runs = await opened;
  const first = runs.close(5);
  expect(runs.close(0)).toBe(first);
  expect(close.mock.calls).toEqual([[5], [0]]);
  await new Promise(setImmediate);
  expect(ended()).toEqual([0, 0]);
  closed.resolve({ status: "abandoned", count: 2 });
  expect(await first).toEqual({ status: "abandoned", count: 2 });
  expect(ended()).toEqual([1, 1]);
  // Whoever opened it closes it.
  expect(host.inference.close).not.toHaveBeenCalled();
});

it("a host that cannot open its runs leaves nothing open that it opened", async () => {
  const failure = new Error("refused");
  const { closed, opened } = hostOver(() => Promise.reject(failure));
  await expect(opened).rejects.toBe(failure);
  expect(closed()).toEqual([1, 1]);
});
