import { inspect } from "node:util";

import { expect, it } from "vitest";

import { OperationRefusal } from "../../../../src/saved/activate/command/refusal.js";
import { acceptText, operationText, type SentOperation } from "../../../support/saved/operating.js";

const value = "sk-live-0123456789";
const schedule = { kind: "schedule", cron: "0 8 * * *" };
const setAutomation = { op: "setAutomation", name: "daily", enabled: true, taskId: "t1", producer: schedule };
const setConnection = {
  ...{ op: "setConnection", name: "mail", driver: "http", address: "https://mail.example.test/" },
  ...{ auth: { header: "Authorization", secret: "token", account: "billing" }, tools: ["request"] },
};
const model = { id: "team/gpt-x", contextTokens: 10_000_000, outputTokens: 1, reasoning: false };
const setProvider = {
  ...{ op: "setProvider", providerId: "own-1", address: "https://own.example.test/v1", models: [model] },
  auth: { secret: "provider-own-1", account: "billing" },
};
const setSecret = { op: "setSecret", name: "token", account: "billing", value };
const setServer = {
  ...{ op: "setServer", limits: { maxDepth: 3 }, captureConversation: false },
  ...{ maxSessions: null, failureTaskId: "t1" },
};

const accepted = (sent: SentOperation & Record<string, unknown>) => acceptText(operationText(sent));

const refused = async (sent: SentOperation & Record<string, unknown>) => {
  const [settled] = await Promise.allSettled([accepted(sent)]);
  if (settled.status === "fulfilled" || !(settled.reason instanceof OperationRefusal)) {
    throw new Error("It was not refused");
  }
  return settled.reason;
};

it("accepts every kind of change, with an ID for each", async () => {
  const changes = [
    setAutomation,
    { ...setAutomation, automationId: "w1", producer: { kind: "poll", taskId: "t2", everyMs: 60_000 }, setId: "a" },
    { op: "switchAutomation", automationId: "w2", enabled: false },
    { op: "removeAutomation", automationId: "w3" },
    setConnection,
    { op: "removeConnection", connectionId: "c1" },
    { ...setProvider, models: Array.from({ length: 200 }, () => ({ ...model, id: "x".repeat(256) })) },
    { ...setProvider, providerId: "openai", address: null, models: [] },
    { op: "removeProvider", providerId: "x".repeat(32) },
    setSecret,
    { op: "deleteSecret", name: "old" },
    setServer,
  ];
  const { request, newIds } = await accepted({ changes });
  const withoutValue = { op: "setSecret", name: "token", account: "billing" };
  expect(request.changes).toEqual(changes.map(change => (change === setSecret ? withoutValue : change)));
  expect(new Set(newIds).size).toBe(changes.length);
});

it("keeps the value of a secret apart from everything that is told of the command", async () => {
  const { request, receipt, secrets } = await accepted({ changes: [setSecret] });
  expect(secrets).toEqual(new Map([["token", value]]));
  expect(JSON.stringify(request)).not.toContain(value);
  // A retry with another value has to be another command.
  expect(Buffer.from(receipt.intent).toString()).toContain(value);
  expect(Buffer.from(receipt.preconditions).toString()).not.toContain(value);
});

it("binds the command to all that its sender saw", async () => {
  const seen = await accepted({ changes: [setServer] });
  const others = [{ liveId: "a2" }, { ownerGeneration: "1" }].map(other =>
    accepted({ changes: [setServer], ...other }),
  );
  for (const { receipt } of await Promise.all(others)) {
    expect(Buffer.compare(receipt.preconditions, seen.receipt.preconditions)).not.toBe(0);
  }
  expect(seen.receipt).toMatchObject({ principal: "someone@example.test", operation: "operate" });
});

it.each<[string, string, Record<string, unknown>]>([
  ["malformed", "/changes", { changes: [] }],
  ["malformed", "/changes", { changes: Array.from({ length: 201 }, () => setAutomation) }],
  ["malformed", "/changes/0", { changes: [{ ...setAutomation, closure: "x" }] }],
  [
    "malformed",
    "/changes/0/producer/everyMs",
    {
      changes: [{ ...setAutomation, producer: { kind: "poll", taskId: "t2", everyMs: 1500 } }],
    },
  ],
  ["malformed", "/changes/0/auth", { changes: [{ ...setConnection, auth: { header: "a", secret: "b" } }] }],
  ["malformed", "/changes/0/limits/maxDepth", { changes: [{ ...setServer, limits: { maxDepth: -1 } }] }],
  ["malformed", "/changes/0/limits/maxBytes", { changes: [{ ...setServer, limits: { maxBytes: 67_108_865 } }] }],
  ["malformed", "/intent", { changes: [setServer], intent: "rotate" }],
  ["malformed", "/ownerGeneration", { changes: [setServer], ownerGeneration: "9999999999999999999" }],
  ["malformed", "/requestId", { changes: [setServer], restoreEpoch: "2" }],
  ["installation", "/installationId", { changes: [setServer], installationId: "i2" }],
  [
    "duplicate",
    "/changes/1",
    {
      changes: [
        { op: "switchAutomation", automationId: "w", enabled: false },
        { op: "removeAutomation", automationId: "w" },
      ],
    },
  ],
  [
    "secret_name",
    "/changes/0/auth/secret",
    { changes: [{ ...setProvider, auth: { secret: `Bearer ${value}`, account: null } }] },
  ],
  ["duplicate", "/changes/1", { changes: [setProvider, { op: "removeProvider", providerId: "own-1" }] }],
  ["duplicate", "/changes/1", { changes: [setSecret, { op: "deleteSecret", name: "token" }] }],
  ["duplicate", "/changes/1", { changes: [setServer, setServer] }],
  ["inexact_number", "/changes/0", { changes: [{ ...setAutomation, input: { n: 2 ** 60 } }] }],
  ["secret_name", "/changes/0/name", { changes: [{ ...setSecret, name: "my token" }] }],
  ["secret_value", "/changes/0/value", { changes: [{ ...setSecret, value: `${value}\n` }] }],
  ["secret_value", "/changes/0/value", { changes: [{ ...setSecret, value: "x".repeat(8193) }] }],
])("refuses what is %s at %s", async (reason, pointer, sent) => {
  const refusal = await refused(sent as never);
  expect(refusal.reason).toBe(reason);
  // For a value of several forms, the schema tells the whole of it.
  expect(pointer.startsWith(refusal.pointer) && refusal.pointer.length > 0).toBe(true);
  expect(inspect(refusal, { depth: 9 })).not.toContain(value);
});

it.each<[string, object]>([
  ...["", "Own", "-own", "own/1", "x".repeat(33)].map((id): [string, object] => ["/providerId", { providerId: id }]),
  ["/models", { models: Array.from({ length: 201 }, () => model) }],
  ["/models/0/id", { models: [{ ...model, id: "x".repeat(257) }] }],
  ["/models/0/id", { models: [{ ...model, id: "a\u0007" }] }],
  ["/models/0/id", { models: [{ ...model, id: "" }] }],
  ["/models/0/id", { models: [{ ...model, id: "a b" }] }],
  ["/models/0/id", { models: [{ ...model, id: "a//b" }] }],
  ["/models/0/contextTokens", { models: [{ ...model, contextTokens: 10_000_001 }] }],
  ["/models/0/outputTokens", { models: [{ ...model, outputTokens: 0 }] }],
  ["/models/0/outputTokens", { models: [{ ...model, outputTokens: 1.5 }] }],
  ["/auth", { auth: null }],
])("refuses a provider that is malformed at %s", async (pointer, wrong) => {
  const refusal = await refused({ changes: [{ ...setProvider, ...wrong }] });
  expect(refusal).toMatchObject({ reason: "malformed", pointer: "/changes/0" + pointer });
});
