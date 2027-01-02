import { expect, it } from "vitest";

import { type SettingsFault, settingsFaults } from "../../../../src/saved/activate/settings/rules.js";
import { httpConnection, mcpConnection, scheduledWorkflow, settingsOf } from "../../../support/saved/operating.js";

const auth = { header: "Authorization", secret: "token", account: "billing" };

it("finds nothing wrong with settings that keep the rules", async () => {
  const connections = [httpConnection("c1", { auth }), mcpConnection("c2", { auth }), httpConnection("c3")];
  const workflows = [scheduledWorkflow("w1", "t", { set: "a.b" }), scheduledWorkflow("w2", "t")];
  expect(await settingsFaults(settingsOf({ workflows, connections }))).toEqual([]);
});

it.each<[SettingsFault["code"], Parameters<typeof settingsOf>[0]]>([
  ["workflow_name", { workflows: [scheduledWorkflow("x", "t", { name: " padded" })] }],
  ["workflow_name", { workflows: [scheduledWorkflow("x", "t", { name: "\ud800" })] }],
  ["workflow_set", { workflows: [scheduledWorkflow("x", "t", { set: "a/b" })] }],
  ["workflow_set", { workflows: [scheduledWorkflow("x", "t", { set: "DEFAULT" })] }],
  [
    "workflow_name_taken",
    { workflows: [scheduledWorkflow("w1", "t", { name: "one" }), scheduledWorkflow("x", "t", { name: "one" })] },
  ],
  ["connection_refused", { connections: [httpConnection("x", { name: "kv" })] }],
  ["connection_refused", { connections: [httpConnection("x", { address: "https://me:word@mail.example.test" })] }],
  ["connection_refused", { connections: [httpConnection("x", { auth: { ...auth, header: "Host" } })] }],
  [
    "connection_name_taken",
    { connections: [httpConnection("c1", { name: "mail" }), httpConnection("x", { name: "mail" })] },
  ],
  [
    "account_contradicted",
    { connections: [httpConnection("c1", { auth }), httpConnection("x", { auth: { ...auth, account: "other" } })] },
  ],
  [
    "account_contradicted",
    { connections: [httpConnection("c1", { auth }), httpConnection("x", { auth: { ...auth, account: null } })] },
  ],
])("finds %s", async (code, given) => {
  const faults = await settingsFaults(settingsOf(given));
  expect(faults).toEqual([{ code, kind: given.workflows ? "workflow" : "connection", id: "x" }]);
});
