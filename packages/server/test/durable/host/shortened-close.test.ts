import { expect, onTestFinished, vi } from "vitest";

import { type HostTool, inMemoryKeyValueStore } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { openDurableHost } from "../../../dist/durable/host/open.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { builtRing } from "../../support/durable/built-ring.ts";
import { longGraceMs, promptly, shutDowns } from "../../support/durable/closing.ts";
import { toolOf } from "../../support/durable/graph.ts";
import { admitted, hostedDatabase, outline, patience, scriptOf, statusOf } from "../../support/durable/hosted.ts";
import { readyConnections } from "../../support/durable/ready-connections.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { contentHost } from "../../support/durable/sending.ts";
import { durableTest } from "../../support/durable/test.ts";
import { driverOf } from "../../support/durable/world.ts";
import { databaseUrl, openPool } from "../../support/store/database.js";
import { repository } from "../../support/ref-workspace.js";

durableTest("a second close of the host cuts off at once what the first one lets go on", async ({ durable }) => {
  // The process has one library, which the host launches in place of the worker.
  await promptly(durable.runs().close(longGraceMs));
  const stored = await hostedDatabase();
  const url = databaseUrl(stored.database);
  const db = openPool(url);
  onTestFinished(() => db.end());
  const letGo = Promise.withResolvers<undefined>();
  const execute = vi.fn<HostTool["execute"]>(() => letGo.promise.then(() => ({})));
  const { connections } = scripted({ desk: [toolOf("desk/first", { execute })] });
  const closeSandboxes = vi.fn();
  const sandboxes = () => {
    const driver = createTypeScriptDriver({ timeoutMs: 600_000 });
    return { ...driver, close: () => driver.close().finally(closeSandboxes) };
  };
  const { revisions } = stored;
  const reached = { connections: readyConnections(connections), changes: contentHost };
  const host = { keys: builtRing, db, revisions, ...reached, policy: toolPolicy, inference: driverOf({}) };
  const open = () =>
    openDurableHost(
      { ...host, keyValues: inMemoryKeyValueStore(), log: () => undefined },
      { url, pollingIntervalMs: 20 },
      { sandboxes },
    );
  const runs = await open();
  runs.ready();
  const files = await repository(scriptOf("jobs/root", "return await tools.only({});", { only: "desk/first" }));
  const run = await admitted(stored, files, { identity: connections.identity });
  await runs.start({ id: run.id, input: run.sealed, timeoutMs: 600_000, attributes: {} });
  await expect.poll(() => execute.mock.calls, patience).toHaveLength(1);
  const before = await outline(stored.database, run.id);

  const shutDown = shutDowns();
  const first = runs.close(longGraceMs);
  await new Promise(setImmediate);
  expect(shutDown).not.toHaveBeenCalled();
  const isStopped = () => execute.mock.calls[0]?.[1].aborted;
  expect(isStopped()).toBe(false);
  const second = runs.close(0);
  expect(isStopped()).toBe(true);
  expect(second).toBe(first);
  expect(await promptly(second)).toEqual({ status: "abandoned", count: 1 });
  expect(shutDown).toHaveBeenCalledOnce();
  expect(closeSandboxes).toHaveBeenCalledOnce();
  await expect(durable.launch()).rejects.toThrow("This process already has durable runs open");
  expect(await statusOf(stored.database, run.id)).toBe("PENDING");

  letGo.resolve(undefined);
  await expect.poll(() => durable.launch().then(() => "launched", String), patience).toBe("launched");
  expect(await outline(stored.database, run.id)).toEqual(before);
  expect(execute).toHaveBeenCalledOnce();
  durable.runs().ready();
});
