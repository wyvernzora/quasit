import { expect, test } from "vitest";

import type { LiveSettings } from "../../../src/saved/settings.js";
import { headsOf } from "../../support/saved-api.js";
import { openedSettings, automationOf } from "../../support/settings-api.js";

const changes = [{ op: "switchAutomation", automationId: "w1", enabled: true }] as const;
const nightly = automationOf();

/** What the switch of `nightly` does, if it is called as its user saw it. */
const switched = ({ automations }: LiveSettings) =>
  automations[0]?.name === nightly.name ? { intent: "configure" as const, changes: [...changes] } : undefined;

/** A server with `nightly`, its settings read, and then moved by somebody else. */
async function movedServer(move: Partial<LiveSettings>) {
  const server = await openedSettings({ automations: [nightly] });
  server.now = { ...server.now, ...move };
  const { changeEntry } = await import("../../../src/automations/change/entry.js");
  return { server, settled: await changeEntry("switch/w1", switched) };
}

test.each([
  [
    "another automation was added",
    { heads: headsOf({ liveId: "a2" }), automations: [nightly, automationOf({ name: "b" })] },
  ],
  ["the server was started again", { ownerGeneration: "2" }],
])("where %s the one change is sent again as another command", async (_, move) => {
  const { server, settled } = await movedServer(move);
  expect(settled).toMatchObject({ state: "completed" });
  expect(server.sent.map(one => one.changes)).toEqual([changes, changes]);
  expect(server.sent[1]?.requestId).not.toBe(server.sent[0]?.requestId);
});

test("where the entry itself was changed nothing more is sent", async () => {
  const automations = [automationOf({ name: "hourly" })];
  const { server, settled } = await movedServer({ heads: headsOf({ liveId: "a2" }), automations });
  expect(settled).toEqual({ state: "conflict" });
  expect(server.sent).toHaveLength(1);
});

test("a change that waited while the server was restored is not sent", async () => {
  const restored = Promise.withResolvers<undefined>();
  const heads = headsOf({ restoreEpoch: "2" });
  const server = await openedSettings({ automations: [nightly] }, async () => {
    await restored.promise;
    server.now = { ...server.now, heads };
    return Response.json({ state: "completed", result: { created: [] }, heads });
  });
  const { changeEntry } = await import("../../../src/automations/change/entry.js");
  const earlier = changeEntry("switch/w0", switched);
  const later = changeEntry("switch/w1", switched);
  restored.resolve(undefined);
  await earlier;
  expect(await later).toMatchObject({ state: "refused" });
  expect(server.sent).toHaveLength(1);
});
