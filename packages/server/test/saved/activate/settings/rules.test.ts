import { expect, it } from "vitest";

import { type SettingsFault, settingsFaults } from "../../../../src/saved/activate/settings/rules.js";
import { httpConnection, mcpConnection, scheduledAutomation, settingsOf } from "../../../support/saved/operating.js";

const auth = { header: "Authorization", secret: "token", account: "billing" };

it("finds nothing wrong with settings that keep the rules", async () => {
  const connections = [httpConnection("c1", { auth }), mcpConnection("c2", { auth }), httpConnection("c3")];
  const automations = [
    scheduledAutomation("w1", "t", { name: "one", setId: "s1" }),
    scheduledAutomation("w2", "t", { name: "one" }),
  ];
  expect(await settingsFaults(settingsOf({ automations, connections }), new Set(["s1"]))).toEqual([]);
});

it.each<[SettingsFault["code"], Parameters<typeof settingsOf>[0]]>([
  ["automation_name", { automations: [scheduledAutomation("x", "t", { name: " padded" })] }],
  ["automation_name", { automations: [scheduledAutomation("x", "t", { name: "\ud800" })] }],
  ["automation_name", { automations: [scheduledAutomation("x", "t", { name: "ops/nightly" })] }],
  ["automation_set", { automations: [scheduledAutomation("x", "t", { setId: "gone" })] }],
  [
    "automation_name_taken",
    { automations: [scheduledAutomation("w1", "t", { name: "one" }), scheduledAutomation("x", "t", { name: "One" })] },
  ],
  [
    // The set of the first is gone, so it is in the default set.
    "automation_name_taken",
    {
      automations: [
        scheduledAutomation("w1", "t", { name: "one" }),
        scheduledAutomation("x", "t", { name: "one", setId: "gone" }),
      ],
    },
  ],
  ["connection_refused", { connections: [httpConnection("x", { name: "kv" })] }],
  ["connection_refused", { connections: [httpConnection("x", { name: "approval" })] }],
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
  const faults = await settingsFaults(settingsOf(given), new Set());
  expect(faults).toEqual([{ code, kind: given.automations ? "automation" : "connection", id: "x" }]);
});
