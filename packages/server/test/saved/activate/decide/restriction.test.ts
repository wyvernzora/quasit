import { expect, test } from "vitest";

import { findingsOf } from "../../../../src/saved/activate/decide/restriction.js";
import type { SavedServer, SavedSettings } from "../../../../src/saved/activate/settings/form.js";
import { httpConnection, ownProvider, scheduledAutomation, settingsOf } from "../../../support/saved/operating.js";

const auth = { header: "authorization", secret: "token", account: "team" };
const mail = httpConnection("mail", { auth, tools: ["read", "send"] });
const morning = scheduledAutomation("w1", "report");
const noon = scheduledAutomation("w2", "report", { enabled: false });
const server: Partial<SavedServer> = {
  limits: { maxToolCalls: 10 },
  captureConversation: true,
  maxSessions: 4,
  failureTaskId: "f",
};
const litellm = ownProvider("litellm", { auth: { secret: "key", account: "team" } });
const before = settingsOf({ automations: [morning, noon], connections: [mail], providers: [litellm], server });

interface Given extends Partial<Omit<SavedSettings, "server">> {
  readonly server?: Partial<SavedServer>;
  readonly set?: Readonly<Record<string, string | null>>;
  /** The secrets with a value before. */
  readonly held?: readonly string[];
  /** What the server had otherwise before. */
  readonly was?: Partial<SavedServer>;
}

function findings({ set = {}, server: changed, held = ["token"], was, ...given }: Given) {
  const earlier = { ...before, server: { ...before.server, ...was } };
  const settings = { ...earlier, ...given, server: { ...earlier.server, ...changed } };
  return findingsOf(earlier, new Set(held), {
    ...{ settings, set: new Map(Object.entries(set)), deleted: [], held: new Set<string>() },
  });
}

const off = { ...morning, enabled: false };

test.each<[string, Given, string]>([
  ["an automation that is switched off", { automations: [off, noon] }, "workflow_disabled"],
  ["a provider that is removed", { providers: [] }, "provider_removed"],
  ["a new key of the same account", { held: ["key"], set: { key: "team" } }, "secret_renewed"],
  ["a lower limit", { server: { limits: { maxToolCalls: 9 } } }, "server_narrowed"],
  ["fewer sessions", { server: { maxSessions: 1 } }, "server_narrowed"],
  ["conversations that are not kept", { server: { captureConversation: false } }, "server_narrowed"],
  ["no failure task", { server: { failureTaskId: null } }, "server_narrowed"],
])("%s only takes away", (_, given, kind) => {
  expect(findings(given)).toMatchObject({ reductions: [{ kind }], expansions: [] });
});

const moved = { ...mail, address: "https://elsewhere.example.test/" };

test.each<[string, Given, string]>([
  ["another destination under a new value", { connections: [moved], set: { token: "team" } }, "connection"],
  ["another destination with fewer tools", { connections: [{ ...moved, tools: ["read"] }] }, "connection"],
  ["another account", { connections: [{ ...mail, auth: { ...auth, account: "other" } }] }, "connection"],
  ["another header", { connections: [{ ...mail, auth: { ...auth, header: "x-key" } }] }, "connection"],
  ["no credential", { connections: [{ ...mail, auth: null }] }, "connection"],
  ["a tool in the place of another", { connections: [{ ...mail, tools: ["read", "drop"] }] }, "connection"],
  ["all tools", { connections: [{ ...mail, tools: "all" }] }, "connection"],
  ["a new connection", { connections: [mail, httpConnection("other")] }, "connection"],
  ["a new provider", { providers: [litellm, ownProvider("other")] }, "provider"],
  ["a provider with fewer models", { providers: [{ ...litellm, models: [] }] }, "provider"],
  ["an automation that is switched on beside one off", { automations: [off, { ...noon, enabled: true }] }, "workflow"],
  ["another task while it is switched off", { automations: [{ ...off, taskId: "other" }, noon] }, "workflow"],
  ["an automation that is off but another", { automations: [morning, { ...noon, input: { all: true } }] }, "workflow"],
  ["a value of no known account", { set: { token: null } }, "secret"],
  ["a value for a name that no connection has", { set: { other: "team" } }, "secret"],
  ["a value where it was deleted", { held: [], set: { token: "team" } }, "secret"],
  ["a value of another account than before", { set: { token: "other" } }, "secret"],
  ["a higher limit beside a lower one", { server: { limits: { maxToolCalls: 11 }, maxSessions: 1 } }, "server"],
  ["the host's own limit", { server: { limits: {} } }, "server"],
  ["a limit where the host's own was", { was: { limits: {} }, server: { limits: { maxToolCalls: 10 } } }, "server"],
  [
    "conversations that are kept",
    { was: { captureConversation: false }, server: { captureConversation: true } },
    "server",
  ],
  ["the host's own number of sessions", { server: { maxSessions: null } }, "server"],
  ["another failure task", { server: { failureTaskId: "g" } }, "server"],
])("%s is no restriction", (_, given, kind) => {
  expect(findings(given).expansions).toMatchObject([{ kind }]);
});
