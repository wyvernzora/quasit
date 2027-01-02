import { expect, test } from "vitest";

import { headsOf } from "../../support/saved-api.js";
import { connectionOf, openedSettings, providerOf } from "../../support/settings-api.js";

const removal = { op: "removeConnection", connectionId: "mail" };

test.each([
  ["with its secret", {}, ["mail"], [removal, { op: "deleteSecret", name: "mail" }]],
  [
    "without a secret that another sends",
    { connections: [connectionOf(), connectionOf({ connectionId: "post", name: "post" })] },
    ["mail"],
    [removal],
  ],
  [
    "without the key of a provider",
    { providers: [providerOf({ auth: { secret: "mail", account: "me" } })] },
    ["mail"],
    [removal],
  ],
  ["without a secret that has no value", {}, [], [removal]],
])("a connection is deleted %s in one request", async (_, others, secrets, changes) => {
  const server = await openedSettings({ connections: [connectionOf()], ...others, secrets });
  const { deleteConnection } = await import("../../../src/connections/page/delete.js");
  await deleteConnection(connectionOf());
  expect(server.sent.map(sent => sent.changes)).toEqual([changes]);
});

test("a connection that changed since it was shown is not deleted", async () => {
  const server = await openedSettings({ connections: [connectionOf()], secrets: ["mail"] });
  const connections = [connectionOf({ address: "https://other.invalid" })];
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), connections };
  const { deleteConnection } = await import("../../../src/connections/page/delete.js");
  expect(await deleteConnection(connectionOf())).toEqual({ state: "conflict" });
  expect(server.sent).toHaveLength(1);
});
