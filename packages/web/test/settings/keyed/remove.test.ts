import { expect, test } from "vitest";

import { askersText, removeProvider as imported } from "../../../src/settings/keyed/remove.js";
import type { Members, NamedTask } from "../../../src/saved/members.js";
import { connectionOf, openedSettings, providerOf } from "../../support/settings-api.js";

const own = providerOf();
const removal = { op: "removeProvider", providerId: "own" };
const sender = connectionOf({ auth: { header: "Authorization", secret: "provider-own", account: "team" } });

async function opened(given: Parameters<typeof openedSettings>[0]) {
  const server = await openedSettings(given);
  const { removeProvider }: { removeProvider: typeof imported } = await import("../../../src/settings/keyed/remove.js");
  return { server, removeProvider };
}

test.each([
  ["with its key", [], ["provider-own"], [removal, { op: "deleteSecret", name: "provider-own" }]],
  ["without a key that a connection sends too", [sender], ["provider-own"], [removal]],
  ["without a key that has no value", [], [], [removal]],
])("a provider is removed %s in one request", async (_, connections, secrets, changes) => {
  const { server, removeProvider } = await opened({ providers: [own], connections, secrets });
  expect(await removeProvider(own)).toMatchObject({ state: "completed" });
  expect(server.sent).toMatchObject([{ intent: "restrict", changes }]);
});

test("a provider that is not as it was shown is not removed", async () => {
  const { server, removeProvider } = await opened({ providers: [own], secrets: ["provider-own"] });
  expect(await removeProvider(providerOf({ address: "https://other.invalid/v1" }))).toEqual({ state: "conflict" });
  expect(server.sent).toEqual([]);
});

test("the question names the published tasks whose model is of the provider", () => {
  const taskOf = (name: string, model: string, driver = "inference") =>
    [name, { name, driver, options: JSON.stringify({ model }) } as NamedTask] as const;
  const tasks: Members["tasks"] = new Map([
    ...[taskOf("triage", "own/team/gpt-x"), taskOf("answer", "own/small")],
    ...[taskOf("other", "owner/small"), taskOf("code", "own/small", "typescript")],
  ]);
  const value = { snapshotId: "s1", tasks, cases: [] };
  expect(askersText(own, { value })).toBe("Used by answer and triage. Their runs will fail.");
  expect(askersText(providerOf({ providerId: "xai", address: null }), { value })).toBe("No published task uses it.");
  expect(askersText(own, { error: "Gone" })).toBe("The tasks could not be read, so some may use it.");
});
