import { expect, test } from "vitest";

import type { OperationChange } from "../../../../src/saved/activate/command/request.js";
import { applyChanges, type AppliedChanges, type KnownState } from "../../../../src/saved/activate/settings/apply.js";
import { secretFaults } from "../../../../src/saved/activate/settings/secrets.js";
import { httpConnection, scheduledAutomation, settingsOf } from "../../../support/saved/operating.js";

const auth = { header: "authorization", secret: "token", account: "team" };
const { id: mailId, ...mail } = httpConnection("mail", { auth });
const settings = settingsOf({
  automations: [scheduledAutomation("w1", "report")],
  connections: [{ ...mail, id: mailId }],
});
const nothing: KnownState = {
  ...{ held: new Set(["token"]), sets: new Set() },
  ...{ automationIds: new Set(), connectionIds: new Set() },
};

const apply = (changes: readonly OperationChange[], known: Partial<KnownState> = {}, from = settings) =>
  applyChanges(
    from,
    { request: { changes }, newIds: changes.map((_, index) => `new${String(index)}`) },
    { ...nothing, ...known },
  );

const { enabled, taskId, producer } = scheduledAutomation("w1", "report");
const setAutomation = { op: "setAutomation", name: "first", enabled, taskId, producer } as const;
const setMail = { op: "setConnection", ...mail } as const;

test("the changes are made to what is there, and a new thing has the ID that was made for it", () => {
  const applied = apply([
    { op: "switchAutomation", automationId: "w1", enabled: false },
    { ...setAutomation, name: "second" },
    { op: "removeConnection", connectionId: mailId },
    { op: "setSecret", name: "other", account: "team" },
    { op: "deleteSecret", name: "token" },
  ]) as AppliedChanges;
  expect(applied.settings.automations).toMatchObject([
    { id: "w1", enabled: false },
    { id: "new1", name: "second", setId: null, input: {}, overlap: false },
  ]);
  expect(applied).toMatchObject({ settings: { connections: [] }, held: new Set(["other"]), deleted: ["token"] });
  expect(settings.automations[0]?.enabled).toBe(true);
});

test("only what is there can be changed, or come back under its ID once it was removed", () => {
  const changes = [
    { op: "switchAutomation", automationId: "w2", enabled: false },
    { ...setAutomation, automationId: "w3" },
    { ...setMail, connectionId: "c3" },
    { op: "deleteSecret", name: "other" },
  ] as const;
  expect(apply(changes)).toEqual({
    faults: [
      { code: "unknown_automation", change: 0 },
      { code: "unknown_automation", change: 1 },
      { code: "unknown_connection", change: 2 },
      { code: "unknown_secret", change: 3 },
    ],
  });
  const known = { automationIds: new Set(["w3"]), connectionIds: new Set(["c3"]) };
  expect(apply(changes.slice(1, 3), known)).toMatchObject({
    settings: { automations: [{ id: "w1" }, { id: "w3" }], connections: [{ id: mailId }, { id: "c3" }] },
  });
});

const swapped = { ...setMail, connectionId: mailId, auth: { ...auth, account: "other" } };
const value = (account: string | null, name = "token") => ({ op: "setSecret", name, account }) as const;

test.each<[string, readonly OperationChange[], string[]]>([
  ["a new value of the same account", [value("team")], []],
  ["a value of another account", [value("other")], ["account_mismatch"]],
  ["another account without a value", [swapped], ["secret_required"]],
  ["another account with its value", [swapped, value("other")], []],
  ["a value that nothing uses", [value("team", "spare")], ["unused_secret"]],
  ["a connection that takes up a value of its account", [{ ...setMail, name: "second" }], []],
  [
    "a connection that takes up another name",
    [{ ...setMail, name: "second", auth: { ...auth, secret: "left" } }],
    ["secret_required"],
  ],
])("%s is told apart by whose the value is said to be", (_name, changes, codes) => {
  const applied = apply(changes, { held: new Set(["token", "left"]) }) as AppliedChanges;
  expect(secretFaults(settings, applied).map(({ code }) => code)).toEqual(codes);
});

const moved = (address: string) => ({ ...setMail, connectionId: mailId, address });
const elsewhere = "https://other.example.test/";

test.each<[string, readonly OperationChange[], boolean]>([
  ["another host", [moved(elsewhere)], true],
  ["another port", [moved("https://mail.example.test:8443/")], true],
  ["http for https", [moved("http://mail.example.test/")], true],
  ["an address that is no URL", [moved("mail.example.test")], true],
  ["a second connection to another host", [{ ...setMail, name: "second", address: elsewhere }], true],
  [
    "a connection to another host in the place of the first",
    [
      { op: "removeConnection", connectionId: mailId },
      { ...setMail, address: elsewhere },
    ],
    true,
  ],
  ["another path", [moved("https://mail.example.test/v2")], false],
  ["the same port spelled out", [moved("https://mail.example.test:443/")], false],
  ["another name and other tools", [{ ...setMail, connectionId: mailId, name: "post", tools: [] }], false],
])("%s is given the value again only if it was not sent there before", (_name, changes, isAsked) => {
  const codesOf = (given: readonly OperationChange[]) =>
    secretFaults(settings, apply(given) as AppliedChanges).map(({ code }) => code);
  expect(codesOf(changes)).toEqual(isAsked ? ["secret_required"] : []);
  expect(codesOf([...changes, value("team")])).toEqual([]);
});
