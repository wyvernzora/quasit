import { expect, it } from "vitest";

import type { SavedProvider } from "../../../../src/saved/activate/settings/form.js";
import { type SettingsFault, settingsFaults } from "../../../../src/saved/activate/settings/rules.js";
import {
  httpConnection,
  mcpConnection,
  ownProvider,
  scheduledAutomation,
  settingsOf,
} from "../../../support/saved/operating.js";

const auth = { header: "Authorization", secret: "token", account: "billing" };
const bare = { address: null, models: [] };

it("finds nothing wrong with settings that keep the rules", async () => {
  const connections = [httpConnection("c1", { auth }), mcpConnection("c2", { auth }), httpConnection("c3")];
  const automations = [
    scheduledAutomation("w1", "t", { name: "one", setId: "s1" }),
    scheduledAutomation("w2", "t", { name: "one" }),
  ];
  const known = ownProvider("openai", { address: null, models: [] });
  const providers = [known, ...Array.from({ length: 49 }, (_, index) => ownProvider(`own${String(index)}`))];
  const settings = settingsOf({ automations, connections, providers });
  expect(await settingsFaults(settings, new Set(["s1"]))).toEqual([]);
});

const [model] = ownProvider("x").models;

it.each<[string, SettingsFault["code"], SavedProvider]>([
  ["an ID that the driver uses", "provider_refused", ownProvider("openai-codex")],
  ["no address and an ID that the driver does not know", "provider_refused", ownProvider("x", bare)],
  ["no address and models", "provider_refused", ownProvider("openai", { address: null })],
  ["a password in its address", "provider_refused", ownProvider("x", { address: "https://me:word@x.example.test/" })],
  ["a space after its address", "provider_refused", ownProvider("x", { address: "https://x.example.test/v1 " })],
  ["an address of another scheme", "provider_refused", ownProvider("x", { address: "ftp://x.example.test/" })],
  ["two models of one ID", "provider_refused", ownProvider("x", { models: [model, model] as SavedProvider["models"] })],
  [
    "a model that gives more than it takes",
    "provider_refused",
    ownProvider("x", { models: [{ id: "m", contextTokens: 9, outputTokens: 10, reasoning: false }] }),
  ],
  [
    "the secret of a connection under another account",
    "account_contradicted",
    ownProvider("x", { auth: { ...auth, account: "other" } }),
  ],
])("finds a provider with %s", async (_, code, provider) => {
  const given = settingsOf({ connections: [httpConnection("c1", { auth })], providers: [provider] });
  expect(await settingsFaults(given, new Set())).toEqual([{ code, kind: "provider", id: provider.id }]);
});

it("finds a provider that is one too many", async () => {
  const providers = Array.from({ length: 51 }, (_, index) => ownProvider(`own${String(index)}`));
  const faults = await settingsFaults(settingsOf({ providers }), new Set());
  expect(faults).toEqual([{ code: "too_many_providers", kind: "provider", id: "own50" }]);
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
