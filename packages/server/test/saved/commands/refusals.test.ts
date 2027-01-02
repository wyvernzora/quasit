import { expect, it } from "vitest";

import { taskIdOf } from "../../support/saved/by-name.js";
import { accept, authority, caseAt, requestText, type Sent, taskAt } from "../../support/saved/saving.js";

const create = { op: "createTask", taskId: taskIdOf("one"), name: "one", source: "" };
const replace = { op: "replace", taskId: "a", oldText: "x", newText: "y" };
const tool = { alias: "call", target: { kind: "builtin", id: "kv/get" } };
const withTool = (changes: object) => ({ edits: [{ ...create, tools: [{ ...tool, ...changes }] }] });
const a = taskAt("a");
const removal = { op: "deleteTask", taskId: "a", cases: [caseAt("c")], confirm: true };

const refusalOf = (body: string, by = authority) => accept(body, by).catch((error: unknown) => error);

it.each<[string, Sent, string, string]>([
  ["another spelling of a sequence", { codeSeq: "041", edits: [create] }, "malformed", "/codeSeq"],
  ["an ID without a window", { requestId: "w41.n1", edits: [create] }, "malformed", "/requestId"],
  ["a window of another epoch", { restoreEpoch: "2", edits: [create] }, "malformed", "/requestId"],
  [
    "a text that two edits give",
    {
      versions: [a],
      edits: [
        { op: "editTask", taskId: "a", limitsText: "{}" },
        { op: "editTask", taskId: "a", limitsText: "" },
      ],
    },
    "contradictory",
    "/edits/1",
  ],
  ["an ID of a task that is no UUID", { edits: [{ ...create, taskId: "one" }] }, "malformed", "/edits/0/taskId"],
  ["a revision of what a tool leads to", withTool({ revision: "v1" }), "malformed", "/edits/0/tools/0"],
  ["the alias of an answer", withTool({ alias: "submit_response" }), "malformed", "/edits/0/tools/0/alias"],
  ["a member listed twice", { versions: [a, taskAt("a", "v2")], edits: [create] }, "duplicate", "/versions"],
  ["an edit without its version", { edits: [replace] }, "unlisted", "/edits/0"],
  ["two tasks of one ID", { edits: [create, { ...create, name: "two" }] }, "contradictory", "/edits/1"],
  ["an unconfirmed removal", { versions: [a], edits: [{ ...removal, confirm: false }] }, "unconfirmed", "/edits/0"],
  [
    "a removal that says nothing",
    { versions: [a], edits: [{ ...removal, confirm: undefined }] },
    "unconfirmed",
    "/edits/0",
  ],
  ["an edit of what is removed", { versions: [a], edits: [removal, replace] }, "contradictory", "/edits/1"],
  [
    "a source both given and replaced in",
    { versions: [a], edits: [replace, { op: "editTask", taskId: "a", source: "" }] },
    "contradictory",
    "/edits/1",
  ],
  [
    "anything beside a discarded draft",
    { edits: [create, { op: "discardDraft", draftId: "d", liveId: "l", confirm: true }] },
    "contradictory",
    "/edits/1",
  ],
])("refuses %s", async (_case, sent, reason, pointer) => {
  expect(await refusalOf(requestText(sent))).toMatchObject({ name: "SaveRefusal", code: "invalid", reason, pointer });
});

it.each([
  ["b", "taken"],
  ["a/b", "taken"],
  ["default", "taken"],
  ["a/b/c", "refused"],
  ["default/b", "refused"],
])("a task called %s is %s", async (name, outcome) => {
  for (const edit of [
    { ...create, name },
    { op: "renameTask", taskId: "a", name },
  ]) {
    const answer = await refusalOf(requestText({ versions: [a], edits: [edit] }));
    const refusal = { reason: "malformed", pointer: "/edits/0/name" };
    expect(answer).toMatchObject(outcome === "refused" ? refusal : { request: { edits: [{ name }] } });
  }
});

const pinned = (member: string, json: string) =>
  requestText(withTool({ [member]: "PIN" })).replace('"PIN"', () => json);

it.each([
  ["with", '{"id":12345678901234567890}'],
  ["expected", '{"input":{},"output":{"maximum":9007199254740993}}'],
])("refuses a number in `%s` that would be saved as another: %s", async (member, json) => {
  expect(await refusalOf(pinned(member, json))).toMatchObject({
    reason: "inexact_number",
    pointer: `/edits/0/tools/0/${member}`,
    message: expect.stringContaining("Write it as a string") as string,
  });
});

it("takes the numbers in pins that are kept", async () => {
  const command = await accept(pinned("with", '{"most":9007199254740991,"least":-9007199254740991,"part":0.1}'));
  expect(command.request.edits).toMatchObject([
    { tools: [{ with: { most: 9007199254740991, least: -9007199254740991, part: 0.1 } }] },
  ]);
});

it("refuses a request for another installation than the one that was allowed", async () => {
  const refusal = await refusalOf(requestText({ edits: [create] }), { ...authority, installationId: "i2" });
  expect(refusal).toMatchObject({ reason: "installation" });
});
