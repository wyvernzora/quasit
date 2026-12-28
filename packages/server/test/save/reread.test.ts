import { expect, test, vi } from "vitest";

import { inMemoryKeyValueStore, inMemoryTriggerStore } from "@quasit/core";

import { catalogHolder } from "../../src/workspace/catalog-holder.js";
import { connectionHolder } from "../../src/connections/holder.js";
import { serverDeployment } from "../../src/deployment/server.js";
import { serverGate } from "../../src/settings/server-gate.js";
import { settingsKeeper } from "../../src/settings/keeper.js";
import { treeWorkspace } from "../../src/workspace/load.js";
import { manifest, yearly } from "../support/pull-workspace.js";
import { fakeInference, serverWorkspace } from "../support/server-workspace.js";

/** The deployment of a working tree holding `yearly`, which one enabled workflow starts, and the scheduler's spy. */
async function deployment(closing: boolean) {
  const workspace = await serverWorkspace({
    "tasks/yearly/task.yaml": manifest("", "{ type: object, properties: { items: { type: array } } }"),
    "tasks/yearly/task.ts": "export default () => ({});\n",
  });
  const loaded = await treeWorkspace(workspace);
  const store = inMemoryKeyValueStore();
  const replace = vi.fn();
  const log = vi.fn();
  const deployed = serverDeployment({
    host: { workspace, env: {}, inference: () => Promise.resolve(fakeInference().driver) },
    repository: undefined,
    now: { commit: undefined, tasks: loaded.size },
    catalog: catalogHolder(loaded.tasks, workspace),
    loaded,
    recorded: false,
    connections: connectionHolder(() => "secret_missing"),
    server: serverGate({}, log, vi.fn()),
    keyValues: store,
    log,
    notifier: { send: vi.fn(), watch: vi.fn() },
    closing: () => closing,
    keeper: settingsKeeper(store),
    stored: { version: 1, settings: { workflows: [yearly], connections: {}, server: {} } },
    stores: { triggers: inMemoryTriggerStore() },
    scheduler: () => ({ replace, next: () => undefined, request: () => "closed" as const }),
  });
  return { deployed, replace };
}

test("a re-read after a save moves the scheduler onto the workflows that fit the tasks read", async () => {
  const { deployed, replace } = await deployment(false);
  await deployed.reread();
  expect(replace.mock.calls.map(([triggers]) => (triggers as { id: string }[]).map(({ id }) => id))).toEqual([
    [yearly.id],
  ]);
});

test("a re-read that ends once shutdown has begun changes nothing", async () => {
  const { deployed, replace } = await deployment(true);
  await deployed.reread();
  expect(replace).not.toHaveBeenCalled();
});
