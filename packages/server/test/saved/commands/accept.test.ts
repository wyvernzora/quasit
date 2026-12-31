import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { acceptSave, requireReceiptKey } from "../../../src/saved/commands/accept.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import { keyedDigest } from "../../../src/store/saved/receipts/keyed-digest.js";
import { isAuthentic, parseRequestId } from "../../../src/store/saved/receipts/request-id.js";
import { producer } from "../../support/saved/body-streams.js";
import { observedAt, saveBesideUnrelatedError, saveBreakingCaller } from "../../support/saved/examples.js";
import { accept, authority, key, requestText, requestWindow, taskAt } from "../../support/saved/saving.js";

const { request } = saveBreakingCaller;
const text = requestText({ versions: request.versions as never, reads: request.reads as never, edits: request.edits });

it("keeps the bytes as they came, so that another spelling of the same edits is another intent", async () => {
  const command = await accept(text);
  expect(Buffer.from(command.receipt.intent).toString()).toBe(text);
  expect(command.request).toEqual(JSON.parse(text));
  expect(command.receipt).toMatchObject({ principal: authority.principal, operation: "save" });

  const respelled = await accept(text.replace("hahaha", "\\u0068ahaha"));
  expect(respelled.request).toEqual(command.request);
  expect(respelled.receipt.preconditions).toEqual(command.receipt.preconditions);
  const binding = ({ receipt }: typeof command) => keyedDigest(key, ["test", receipt.intent]);
  expect(binding(respelled)).not.toEqual(binding(command));
  expect(binding(await accept(text))).toEqual(binding(command));
});

it.each<[string, Parameters<typeof requestText>[0]]>([
  ["sequence of the draft", { draftSeq: "40", edits: [] }],
  ["sequence of the code", { codeSeq: "40", edits: [] }],
  ["version", { versions: [taskAt("t9")], edits: [] }],
  ["read", { reads: [taskAt("t9")], edits: [] }],
  ["absent name", { absentNames: ["other"], edits: [] }],
  ["removal", { edits: [{ op: "discardDraft", draftId: "d41", liveId: "a40", confirm: true }] }],
])("says in the preconditions which %s was expected", async (_case, sent) => {
  const create = { op: "createTask", name: "one", source: "" };
  const plain = await accept(requestText({ edits: [create] }));
  const other = await accept(requestText({ ...sent, edits: sent.edits.length > 0 ? sent.edits : [create] }));
  const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  expect(digest(other.receipt.preconditions)).not.toBe(digest(plain.receipt.preconditions));
});

it("says in the preconditions which version of a listed task was seen", async () => {
  const preconditionsOf = async (version: string) => {
    const edits = [{ op: "createTask", name: "one", source: "" }];
    return (await accept(requestText({ versions: [taskAt("t9", version)], edits }))).receipt.preconditions;
  };
  expect(await preconditionsOf("v2")).not.toEqual(await preconditionsOf("v1"));
});

it("holds to who was allowed when it was called, and cannot be changed afterwards", async () => {
  const by = { ...authority };
  const stream = producer([text]).stream;
  const accepting = acceptSave(new BodyReader(), { signal: new AbortController().signal, stream }, by);
  by.principal = "another@example.test";
  by.installationId = "i2";
  const command = await accepting;
  expect(command.receipt.principal).toBe(authority.principal);
  expect(() => {
    (command.request.edits as unknown[]).push({});
  }).toThrow(TypeError);
  expect(Object.isFrozen(command.request.versions[0])).toBe(true);
});

it("takes the examples of a save under a real window, and gives each edit an ID", async () => {
  const { edits, absentNames } = saveBesideUnrelatedError.request;
  const command = await accept(requestText({ edits, absentNames }));
  expect(command.request.edits).toEqual(edits);
  expect(new Set(command.newIds).size).toBe(2);
});

it.each([undefined, new Uint8Array(0), new Uint8Array(31)])("starts no receipts without a whole key", configured => {
  expect(() => requireReceiptKey(configured)).toThrow("needs a key of command receipts of at least 32 bytes");
});

it("copies the key, and issues windows that it alone made and that end an hour after the read", () => {
  const configured = Buffer.from(key);
  const own = requireReceiptKey(configured);
  configured.fill(0);
  expect(Buffer.from(own).equals(key)).toBe(true);
  const parts = parseRequestId(requestWindow + ".n");
  expect(parts).toMatchObject({ restoreEpoch: "1", expiresAt: String(observedAt + 3_600_000) });
  expect(parts && isAuthentic(own, authority.principal, parts)).toBe(true);
  expect(parts && isAuthentic(own, "another@example.test", parts)).toBe(false);
});
